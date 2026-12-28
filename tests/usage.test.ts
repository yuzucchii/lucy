import { Routes } from '@slipher/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { UsageDay } from '../src/models/usageDay';
import type { UsageToday } from '../src/access';
import { makeUsageDay } from './factories/usageDay';
import { ALICE, BOB, OWNER, setup, type ShownEmbed, STRANGER, type TestWorld } from './fakeDiscord';

const NOON = Date.UTC(2026, 5, 1, 12);
const DAY = 24 * 60 * 60_000;
const MIDNIGHT = Date.UTC(2026, 5, 2) / 1000;

describe('/usage', () => {
  let world: TestWorld;
  let now: number;

  const start = async (options: Parameters<typeof setup>[0] = {}): Promise<void> => {
    now = NOON;
    world = await setup({ now: () => now, ...options });
    world.model.state.answer = 'Hello.';
  };
  afterEach(() => world.close());

  /** What somebody is shown, by the titles of its blocks. */
  const shownTo = async (user: typeof ALICE, roles?: string[]): Promise<Map<string, ShownEmbed>> => {
    const someone = world.as(user, { roles });
    expect((await someone.run('usage')).ephemeral).toBe(true);
    return new Map((someone.sees().at(-1)?.embeds ?? []).map((embed) => [embed.title, embed]));
  };
  const field = (embed: ShownEmbed | undefined, name: string): string | undefined =>
    embed?.fields.find((one) => one.name === name)?.value;

  test('shows a member their questions of today, their limit, when it starts over and what they may do', async () => {
    await start();
    await world.services.access.save(
      OWNER.id,
      { kind: 'user', id: ALICE.id },
      { level: 'member', withheld: ['web'], dailyQuestions: 5 },
    );
    for (let i = 0; i < 2; i++) await world.post('hi', { author: ALICE, mention: true });
    await world.post('hi', { author: BOB, mention: true });

    const shown = await shownTo(ALICE);

    expect([...shown.keys()]).toEqual(['Your usage']);
    const own = shown.get('Your usage');
    expect(field(own, 'Questions a day')).toBe('5, 2 used today');
    expect(field(own, 'The count starts over')).toBe(`<t:${MIDNIGHT}:F>, <t:${MIDNIGHT}:R>`);
    expect(field(own, 'What you may do')?.split('\n')).toEqual([
      '**Chat**: Ask the bot questions and get answers.',
      '**Files**: Have the bot look at pictures, files and voice messages.',
      '**Reminders**: Have the bot remind you of something later.',
    ]);
    expect(field(own, 'Your access ends')).toBeUndefined();

    now = NOON + DAY;
    expect(field((await shownTo(ALICE)).get('Your usage'), 'Questions a day')).toBe('5, 0 used today');
  });

  test('shows who is let in by a role what that gives, and when it ends', async () => {
    await start({ allowed: [] });
    const subject = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
    await world.services.access.save(OWNER.id, subject, { level: 'member', expiresAt: NOON + DAY });

    const own = (await shownTo(BOB, [world.staffRole.id])).get('Your usage');

    expect(field(own, 'Questions a day')).toBe('No limit, 0 used today');
    expect(field(own, 'What you may do')?.split('\n')).toHaveLength(4);
    expect(field(own, 'Your access ends')).toContain(`<t:${(NOON + DAY) / 1000}:F>`);
  });

  test('shows the owner also what everybody used in the last 7 days, whoever asked most first', async () => {
    await start();
    const ask = async (user: typeof ALICE, times: number): Promise<void> => {
      for (let i = 0; i < times; i++) await world.post('hi', { author: user, mention: true });
    };
    world.model.state.usage = { prompt: 1000, completion: 50 };
    now = NOON - 7 * DAY;
    await ask(BOB, 5);
    now = NOON - 6 * DAY;
    await ask(ALICE, 1);
    now = NOON;
    await ask(ALICE, 2);
    await ask(BOB, 2);

    const shown = await shownTo(OWNER);

    expect([...shown.keys()]).toEqual(['Your usage', 'The last 7 days']);
    expect(field(shown.get('Your usage'), 'Questions a day')).toBe('No limit, 0 used today');
    const all = shown.get('The last 7 days');
    expect(all?.description.split('\n')).toEqual([
      `<@${ALICE.id}>: 3 questions, 3,150 tokens`,
      `<@${BOB.id}>: 2 questions, 2,100 tokens`,
    ]);
    expect(field(all, 'All together')).toBe('5 questions, 5,250 tokens');
  });

  test('sums up whom there is no room for, and fits in a message with the largest numbers', async () => {
    await start();
    const days = Array.from({ length: 45 }, (_, i): UsageDay =>
      makeUsageDay({
        userId: String(18_000_000_000_000_000_000n + BigInt(i)),
        questions: 1_000_000_000 + i,
        promptTokens: 1_000_000_000_000,
        completionTokens: 1_000_000_000_000,
      }),
    );
    vi.spyOn(world.services.usage, 'since').mockResolvedValue(days);

    const all = (await shownTo(OWNER)).get('The last 7 days');

    const lines = all?.description.split('\n') ?? [];
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe('<@18000000000000000044>: 1,000,000,044 questions, 2,000,000,000,000 tokens');
    expect(lines.at(-1)).toBe('and 25 more people');
    expect(field(all, 'All together')).toBe('45,000,000,990 questions, 90,000,000,000,000 tokens');
  });

  test('says so when nobody has asked anything', async () => {
    await start();

    const all = (await shownTo(OWNER)).get('The last 7 days');

    expect(all?.description).toBe('Nobody asked anything.');
    expect(field(all, 'All together')).toBe('0 questions, 0 tokens');
  });

  test('is silent for strangers', async () => {
    await start();

    const { messages, deferred } = await world.as(STRANGER).run('usage');

    expect(messages).toEqual([]);
    expect(deferred).toBe(false);
  });

  test.each(['worked', 'failed'])('shows nothing to someone removed while it was looked up, and that %s', async (outcome) => {
    await start();
    const { promise, resolve, reject } = Promise.withResolvers<UsageToday>();
    const today = vi.spyOn(world.services.usage, 'today').mockReturnValue(promise);
    const asking = world.as(ALICE).run('usage');
    await vi.waitFor(() => expect(today).toHaveBeenCalledTimes(1));

    await world.services.access.remove(OWNER.id, { kind: 'user', id: ALICE.id });
    if (outcome === 'failed') reject(new Error('the disk is full'));
    else resolve({ questions: 1, dailyQuestions: null, promptTokens: 0, completionTokens: 0, resetsAt: NOON });

    expect((await asking).edits).toEqual([]);
    expect(world.bot.restCalls(Routes.deleteOriginalResponse)).toHaveLength(1);
  });

  test('says when it could not be looked up', async () => {
    await start();
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.usage, 'today').mockRejectedValue(new Error('the disk is full'));

    expect((await world.as(ALICE).run('usage')).content).toBe("That failed. The bot's log has the details.");
    expect(logged).toHaveBeenCalledTimes(1);
  });
});
