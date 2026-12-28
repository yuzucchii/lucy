import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AccessList, type Actor, AuditLog, UsageLog } from '../../src/access';
import { estimateTokens } from '../../src/context/tokens';
import { type Database, openDatabase } from '../../src/database';
import { type ChatMessage, type Complete, GatewayError, type ModelReply, StoppedError } from '../../src/llm/gateway';
import { Refusal } from '../../src/refusal';

const OWNER = '800000000000000003';
const ALICE = '800000000000000001';
const BOB = '800000000000000002';
const GUILD = '900000000000000001';
const HELPERS = '900000000000000051';
const DAY = 24 * 60 * 60_000;
/** Half past eleven in the evening in Berlin, and in the afternoon of the same day in New York. */
const NOW = Date.UTC(2026, 5, 1, 21, 30);
const MIDNIGHT_IN_BERLIN = Date.UTC(2026, 5, 1, 22);

const actor = (id: string, ...roleIds: string[]): Actor => ({ id, roleIds });

describe('the logs', () => {
  let database: Database;
  let now: number;

  beforeEach(async () => {
    now = NOW;
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  describe('the record of what was done', () => {
    const SECRET = 'the-discord-token';
    const errors: [string, unknown][] = [];
    let audit: AuditLog;

    beforeEach(() => {
      errors.length = 0;
      audit = new AuditLog(database, {
        now: () => now,
        secrets: [SECRET],
        onError: (message, error) => errors.push([message, error]),
      });
    });

    test('says who did what and when, the latest first', async () => {
      await audit.record({ actorId: OWNER, action: 'ran', subject: 'bash', detail: 'ls' });
      now += 5;
      await audit.record({ actorId: BOB, action: 'started', subject: 'kid-1', detail: 'fix the bug' });
      await audit.record({ actorId: BOB, action: 'started', subject: 'kid-2', detail: '' });

      expect(await audit.latest(2)).toMatchObject([
        { at: NOW + 5, actorId: BOB, action: 'started', subject: 'kid-2', detail: '' },
        { at: NOW + 5, actorId: BOB, action: 'started', subject: 'kid-1', detail: 'fix the bug' },
      ]);
      expect(await audit.latest(10)).toHaveLength(3);
    });

    test('cuts texts to 500 characters after blanking out keys, so that no half of one stays', async () => {
      const detail = `${'x'.repeat(490)}${SECRET} sk-abcdefghijklmnopqrstuvwx`;
      await audit.record({ actorId: OWNER, action: 'ran', subject: `echo ${SECRET}`, detail });
      await audit.record({ actorId: OWNER, action: 'ran', subject: 'bash', detail: 'y'.repeat(500) });
      await audit.record({ actorId: OWNER, action: 'ran', subject: 'bash', detail: `${'y'.repeat(498)}😀😀` });

      const [emoji, whole, cut] = await audit.latest(3);
      expect(cut?.subject).toBe('echo [secret]');
      expect(cut?.detail).toHaveLength(500);
      expect(cut?.detail).toMatch(/^x{490}\[secret\] …$/);
      expect(whole?.detail).toBe('y'.repeat(500));
      // Half an emoji would be no text at all.
      expect(emoji?.detail).toBe(`${'y'.repeat(498)}\ufffd…`);
    });

    test('forgets what is older than a year', async () => {
      const at = now;
      for (const age of [366 * DAY, 365 * DAY + 1, 365 * DAY, 1]) {
        now = at - age;
        await audit.record({ actorId: OWNER, action: 'ran', subject: String(age), detail: '' });
      }
      now = at;

      expect(await audit.forgetOld()).toBe(2);
      expect((await audit.latest(10)).map(({ subject }) => subject)).toEqual(['1', String(365 * DAY)]);
    });

    test('logs a record that cannot be written, and fails nobody', async () => {
      const broken = new Error('disk full');
      const run = vi.spyOn(database, 'run').mockRejectedValue(broken);
      await expect(
        audit.record({ actorId: OWNER, action: 'ran', subject: SECRET, detail: 'ls' }),
      ).resolves.toBeUndefined();
      run.mockRestore();

      expect(errors).toEqual([[`Could not record that Discord user ${OWNER} did this: ran [secret]`, broken]]);
    });

    test('has every change of an entry', async () => {
      const list = await AccessList.open(database, OWNER, { now: () => now, audit });
      const alice = { kind: 'user', id: ALICE } as const;
      await list.save(OWNER, alice, { level: 'member' });
      await list.save(OWNER, alice, {
        level: 'admin',
        granted: ['knowledge'],
        withheld: ['agents', 'web'],
        dailyQuestions: 5,
        expiresAt: NOW + 1000,
      });
      await list.remove(OWNER, alice);
      await list.remove(OWNER, alice);
      await list.save(OWNER, { kind: 'role', id: HELPERS, guildId: GUILD }, { level: 'member' });

      const events = (await audit.latest(10)).reverse();
      const full = `admin; added: Knowledge; taken away: Web search, Agents; questions a day: 5; until <t:${NOW / 1000 + 1}:F>`;
      expect(events.map(({ action, subject, detail }) => [action, subject, detail])).toEqual([
        ['access-added', `<@${ALICE}>`, 'member'],
        ['access-changed', `<@${ALICE}>`, full],
        ['access-removed', `<@${ALICE}>`, full],
        ['access-added', `<@&${HELPERS}>`, 'member'],
      ]);
      expect(events.every(({ actorId }) => actorId === OWNER)).toBe(true);
    });

    test('that cannot be written does not undo the change', async () => {
      vi.spyOn(console, 'error').mockReturnValue();
      const list = await AccessList.open(database, OWNER);
      const { run } = database;
      let calls = 0;
      const spy = vi
        .spyOn(database, 'run')
        .mockImplementation((work) => (++calls === 1 ? run(work) : Promise.reject(new Error('disk full'))));
      await list.save(OWNER, { kind: 'user', id: ALICE }, { level: 'member' });
      spy.mockRestore();

      expect(list.levelOf(ALICE)).toBe('member');
      expect((await AccessList.open(database, OWNER)).levelOf(ALICE)).toBe('member');
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('access-added'), expect.any(Error));
      vi.mocked(console.error).mockRestore();
    });
  });

  describe('what each person uses', () => {
    let access: AccessList;
    let usage: UsageLog;
    const onError = vi.fn();

    beforeEach(async () => {
      onError.mockClear();
      access = await AccessList.open(database, OWNER, { now: () => now });
      usage = new UsageLog(database, { access, timeZone: 'Europe/Berlin', now: () => now, onError });
    });

    const ask = (who: Actor, times: number): Promise<PromiseSettledResult<void>[]> =>
      Promise.allSettled(Array.from({ length: times }, () => usage.begin(who)));
    const counted = (results: readonly PromiseSettledResult<void>[]): number =>
      results.filter(({ status }) => status === 'fulfilled').length;

    test('is held to the daily limit, however many questions come at once', async () => {
      await access.save(OWNER, { kind: 'user', id: ALICE }, { level: 'member', dailyQuestions: 10 });

      expect(counted(await ask(actor(ALICE), 30))).toBe(10);
      expect(await usage.today(actor(ALICE))).toMatchObject({ questions: 10, dailyQuestions: 10 });
    });

    test('starts over at midnight in the bot\'s time zone, which a refusal names', async () => {
      await access.save(OWNER, { kind: 'user', id: ALICE }, { level: 'member', dailyQuestions: 1 });
      await usage.begin(actor(ALICE));

      const refused = expect(usage.begin(actor(ALICE))).rejects;
      await refused.toThrow(`one question a day, and it is used up for today. Ask me again <t:${MIDNIGHT_IN_BERLIN / 1000}:R>.`);
      await expect(usage.begin(actor(ALICE))).rejects.toThrow(Refusal);
      now = MIDNIGHT_IN_BERLIN - 1;
      await expect(usage.begin(actor(ALICE))).rejects.toThrow(Refusal);
      expect((await usage.today(actor(ALICE))).resetsAt).toBe(MIDNIGHT_IN_BERLIN);
      now = MIDNIGHT_IN_BERLIN;
      await expect(usage.begin(actor(ALICE))).resolves.toBeUndefined();
      expect(await usage.today(actor(ALICE))).toMatchObject({ questions: 1, resetsAt: MIDNIGHT_IN_BERLIN + DAY });
    });

    test('refuses in advance what would be refused, and counts nothing for it', async () => {
      await access.save(OWNER, { kind: 'user', id: ALICE }, { level: 'member', dailyQuestions: 2 });
      await usage.begin(actor(ALICE));

      await expect(usage.require(actor(ALICE))).resolves.toBeUndefined();
      expect(await usage.today(actor(ALICE))).toMatchObject({ questions: 1 });
      await usage.begin(actor(ALICE));
      const refused = expect(usage.require(actor(ALICE))).rejects;
      await refused.toThrow(`2 questions a day, and they are used up for today. Ask me again <t:${MIDNIGHT_IN_BERLIN / 1000}:R>.`);
      expect(await usage.today(actor(ALICE))).toMatchObject({ questions: 2 });
      now = MIDNIGHT_IN_BERLIN;
      await expect(usage.require(actor(ALICE))).resolves.toBeUndefined();

      // Nothing holds up the owner, and somebody else is told that the bot is not for them.
      await ask(actor(OWNER), 3);
      await expect(usage.require(actor(OWNER))).resolves.toBeUndefined();
      await expect(usage.require(actor(BOB))).rejects.toThrow('You may not use this bot.');
    });

    test('has no limit for the owner, and the most generous one of someone\'s roles', async () => {
      await access.save(OWNER, { kind: 'role', id: HELPERS, guildId: GUILD }, { level: 'member', dailyQuestions: 2 });
      await access.save(OWNER, { kind: 'role', id: GUILD + '1', guildId: GUILD }, { level: 'member', dailyQuestions: 4 });

      expect(counted(await ask(actor(OWNER), 30))).toBe(30);
      expect(counted(await ask(actor(ALICE, HELPERS), 5))).toBe(2);
      expect(counted(await ask(actor(ALICE, HELPERS, GUILD + '1'), 5))).toBe(2);
      // The count is the person's, not the role's.
      expect(counted(await ask(actor(BOB, HELPERS), 5))).toBe(2);
    });

    test('counts nothing for someone who may not use the bot', async () => {
      await expect(usage.begin(actor(ALICE))).rejects.toThrow('You may not use this bot.');
      expect(await usage.since(1)).toEqual([]);
    });

    const messages: ChatMessage[] = [{ role: 'user', content: 'How are you today?' }];
    const reply = (over: Partial<ModelReply> = {}): ModelReply => ({
      content: 'Fine, thank you.',
      toolCalls: [],
      message: { role: 'assistant', content: 'Fine, thank you.' },
      ...over,
    });

    test('has the tokens of each call, as the gateway says or else estimated', async () => {
      const answers = [reply({ usage: { prompt: 100, completion: 20 } }), reply()];
      const complete: Complete = async () => answers.shift() ?? expect.fail('asked too often');
      const metered = usage.meter(ALICE, complete);

      expect((await metered(messages)).usage).toEqual({ prompt: 100, completion: 20 });
      expect(await usage.today(actor(ALICE))).toMatchObject({ promptTokens: 100, completionTokens: 20 });
      await metered(messages);
      expect(await usage.today(actor(ALICE))).toMatchObject({
        questions: 0,
        promptTokens: 100 + estimateTokens('How are you today?'),
        completionTokens: 20 + estimateTokens('Fine, thank you.'),
      });
      expect(await usage.today(actor(BOB))).toMatchObject({ promptTokens: 0 });
    });

    test('has those of a call that was stopped, and passes that on', async () => {
      const stopped = new StoppedError('Fine, th');
      const metered = usage.meter(ALICE, () => Promise.reject(stopped));

      await expect(metered(messages)).rejects.toBe(stopped);
      expect(await usage.today(actor(ALICE))).toMatchObject({
        promptTokens: estimateTokens('How are you today?'),
        completionTokens: estimateTokens('Fine, th'),
      });
    });

    test('has none of a call that failed', async () => {
      const failed = new GatewayError('busy', 503);
      await expect(usage.meter(ALICE, () => Promise.reject(failed))(messages)).rejects.toBe(failed);
      expect(await usage.since(1)).toEqual([]);
    });

    test('is asked for by the caller\'s own options, and counts tools as read', async () => {
      const complete = vi.fn<Complete>(async () => reply());
      const tools = [{ name: 'look', description: 'Looks.', parameters: {} }];
      await usage.meter(ALICE, complete)(messages, { tools, toolChoice: 'none' });

      expect(complete).toHaveBeenCalledWith(messages, { tools, toolChoice: 'none' });
      const { promptTokens } = await usage.today(actor(ALICE));
      expect(promptTokens).toBe(estimateTokens(`How are you today?\n${JSON.stringify(tools)}`));
    });

    test('is logged when it cannot be booked, and the answer is given all the same', async () => {
      const run = vi.spyOn(database, 'run').mockRejectedValue(new Error('disk full'));
      await expect(usage.meter(ALICE, async () => reply())(messages)).resolves.toMatchObject({ content: 'Fine, thank you.' });
      await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
      run.mockRestore();
    });

    test('is listed for the last days, today included', async () => {
      for (const daysAgo of [2, 1, 0]) {
        now = NOW - daysAgo * DAY;
        await usage.begin(actor(OWNER));
      }

      expect((await usage.since(1)).map(({ day }) => day)).toEqual(['2026-06-01']);
      expect((await usage.since(2)).map(({ day }) => day)).toEqual(['2026-05-31', '2026-06-01']);
    });
  });
});
