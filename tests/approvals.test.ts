import type { ApiUser, DispatchResult } from '@slipher/testing';
import { Routes } from '@slipher/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { Refusal } from '../src/refusal';
import { ALICE, BOB, OWNER, setup, STRANGER, type TestWorld } from './fakeDiscord';
import { type Behaviour, type FakeAgent, fakeAgent, ITSELF, OTHER, request } from './fakeReplyAgent';
import { PATIENCE_MS } from './helpers';

const ID = '01PERMAAAAAAAAAAAAAAAAAAAA';
const ALLOW = `approval:allow:${ID}`;
const DENY = `approval:deny:${ID}`;

const buttonsSchema = z.array(z.object({ components: z.array(z.object({ custom_id: z.string() })) }));

/** The custom ids of the buttons of a message. */
function buttonsOf(message: { components?: unknown } | undefined): string[] {
  return buttonsSchema
    .parse(message?.components ?? [])
    .flatMap((row): string[] => row.components.map((button): string => button.custom_id));
}

/** The event of a request for `command`, as the agent raises it. */
const asking = (command: string, id = ID) => ({
  event: 'permission_requested',
  data: request(id, 'pending', command),
});

describe('allowing what the agent asks for with a button', () => {
  let world: TestWorld;
  let agent: FakeAgent;
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  /** A bot whose owner has asked for something that the agent waits to be allowed, its wait already over. */
  const waiting = async (command = 'npm test', behaviour: Behaviour = {}): Promise<void> => {
    agent = fakeAgent({ ending: 'timeout', events: [asking(command)], requests: [request(ID)], ...behaviour });
    world = await setup({ replyAgent: agent.options, allowed: [[ALICE, 'member'], [BOB, 'admin']] });
    await world.post('run the tests', { author: OWNER, mention: true });
  };
  const press = (user: ApiUser, customId: string): Promise<DispatchResult> =>
    world.bot.clickButton(customId, { user, guildId: world.guild.id, channel: world.general, allowSyntheticSource: true });
  const notice = () => world.sent()[0];
  const answers = (): string[][] => agent.perms().filter((args: string[]): boolean => args[1] !== 'ls');

  test('shows the whole command under Allow once and Deny', async () => {
    const command = 'cd /tmp &&\n  echo "@everyone ||hidden||" > "a b"\u200b';

    await waiting(command);

    expect(notice()?.content).toContain('```\ncd /tmp &&\n  echo "@everyone ||hidden||" > "a b"\\u200b\n```');
    // It notifies the owner, and nothing in the command pings anyone.
    expect(notice()?.allowed_mentions).toEqual({ parse: [], replied_user: true });
    expect(buttonsOf(notice())).toEqual([ALLOW, DENY]);
    expect(agent.perms()).toEqual([]);
  });

  test('allows that one request, once, when the owner presses Allow', async () => {
    await waiting();

    const result = await press(OWNER, ALLOW);

    expect(agent.perms()).toEqual([
      ['perm', 'ls', '--json'],
      ['perm', 'allow', ID, '--scope', 'once'],
    ]);
    expect(result.edits.at(-1)?.content).toContain('✅ Allowed: to run a command');
    expect(result.edits.at(-1)?.content).toContain('npm test');
    expect(result.edits.at(-1)?.components).toEqual([]);
  });

  test('denies it when the owner presses Deny', async () => {
    await waiting();

    const result = await press(OWNER, DENY);

    expect(answers()).toEqual([['perm', 'deny', ID]]);
    expect(result.edits.at(-1)?.content).toContain('❌ Denied');
  });

  test('answers once, however often the buttons are pressed', async () => {
    await waiting();

    const clicker = world.bot.actor({ user: OWNER, guildId: world.guild.id, channel: world.general, session: false });
    const click = (customId: string): PromiseLike<unknown> =>
      clicker.clickButton(customId, { allowSyntheticSource: true });
    await Promise.all([click(ALLOW), click(DENY)]);
    const again = await press(OWNER, ALLOW);

    expect(answers()).toHaveLength(1);
    expect(again.followups[0]?.content).toContain('can no longer be answered');
  });

  test('takes no answer from anyone but the owner, and leaves the buttons for them', async () => {
    await waiting();

    for (const user of [ALICE, BOB, STRANGER]) {
      for (const customId of [ALLOW, DENY]) {
        const result = await press(user, customId);
        expect(result.edits).toEqual([]);
        if (user !== STRANGER) expect(result.content).toContain('Only the owner');
      }
    }
    expect(agent.perms()).toEqual([]);
    await expect(world.services.replyAgent?.answer(BOB.id, ID, true)).rejects.toBeInstanceOf(Refusal);
    expect(agent.perms()).toEqual([]);

    await press(OWNER, ALLOW);
    expect(answers()).toHaveLength(1);
  });

  test.each([
    ['was answered in Malachite', [request(ID, 'allowed')]],
    ['is gone', []],
    ['turns out to be another agent’s', [request(ID, 'pending', 'npm test', OTHER)]],
  ])('does nothing about a request that %s', async (_, known) => {
    await waiting();
    agent.know(known);

    const result = await press(OWNER, ALLOW);

    expect(answers()).toEqual([]);
    expect(result.followups[0]?.content).toContain('Nothing was done');
    expect(result.edits.at(-1)?.components).toEqual([]);
  });

  test('does nothing for a button it does not know, as after a restart', async () => {
    await waiting();

    const result = await press(OWNER, 'approval:allow:01PERMZZZZZZZZZZZZZZZZZZZZ');

    expect(agent.perms()).toEqual([]);
    expect(result.followups[0]?.content).toContain('can no longer be answered');
    expect(result.edits.at(-1)?.components).toEqual([]);
  });

  test('keeps the buttons when Malachite cannot be asked, so that they can be pressed again', async () => {
    await waiting();
    agent.know('not JSON');

    const failed = await press(OWNER, ALLOW);

    expect(failed.followups).toHaveLength(1);
    expect(failed.edits).toEqual([]);
    agent.know([request(ID, 'pending', 'npm test', ITSELF)]);
    await press(OWNER, ALLOW);
    expect(answers()).toEqual([['perm', 'allow', ID, '--scope', 'once']]);
  });

  test.each([
    ['is too long for a message', `echo ${'x'.repeat(2000)}`, 'request.txt'],
    ['would break out of its code block', 'echo "```"', 'request.txt'],
    ['holds something that is blanked out', 'curl -H the-discord-token example.com', '[secret]'],
  ])('offers no button for a command that %s', async (_, command, shownAs) => {
    await waiting(command);

    expect(notice()?.content).toContain('Waiting for your approval in Malachite');
    expect(notice()?.content).toContain(shownAs);
    expect(buttonsOf(notice())).toEqual([]);
  });

  test('does not answer for something that was blanked out, even if asked to', async () => {
    await waiting('curl -H the-discord-token example.com');

    await press(OWNER, ALLOW);

    expect(agent.perms()).toEqual([]);
  });

  test('goes on to the answer once the request that held the agent is allowed', async () => {
    agent = fakeAgent({ ending: 'held', events: [asking('npm test')], requests: [request(ID)] });
    world = await setup({ replyAgent: agent.options });

    const asked = world.post('run the tests', { author: OWNER, mention: true });
    await vi.waitFor(() => expect(buttonsOf(notice())).toEqual([ALLOW, DENY]), PATIENCE_MS);
    await press(OWNER, ALLOW);
    await asked;

    expect(world.sent().at(-1)?.content).toBe('Fixed it.');
    const edited = world.bot
      .restCalls(Routes.editMessage)
      .map((call: { body?: unknown }) => z.object({ content: z.string(), components: z.array(z.unknown()) }).parse(call.body));
    expect(edited).toHaveLength(1);
    expect(edited[0]?.content).toContain('✅ Allowed');
    expect(edited[0]?.components).toEqual([]);
  });

  test('puts the buttons of /ask under a message that the status does not rewrite', async () => {
    agent = fakeAgent({
      ending: 'timeout',
      events: [asking('npm test')],
      requests: [request(ID)],
    });
    world = await setup({ replyAgent: agent.options });
    const from = { user: OWNER, guildId: world.guild.id, channel: world.general };

    const result = await world.bot.slash({ name: 'ask', options: { question: 'run the tests' }, ...from });

    expect(result.followups.map(buttonsOf)).toEqual([[ALLOW, DENY]]);
    expect(result.edits.map((edit) => edit.content).join('\n')).not.toContain('npm test');
  });
});
