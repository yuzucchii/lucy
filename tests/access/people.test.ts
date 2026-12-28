import { type ApiUser, type DispatchResult, Routes } from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command, type CommandContext, Declare, Middlewares, PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { type AccessChange, type AccessSubject, PERMISSION_TEXTS } from '../../src/access';
import { openDatabase } from '../../src/database';
import { spawnCard } from '../../src/discord/confirmCard';
import type { ChatMessage, CompletionOptions, ModelReply } from '../../src/llm/gateway';
import type { ToolResult } from '../../src/malachite/client';
import type { ChildAgent } from '../../src/malachite/replies';
import { AgentChannelStore } from '../../src/storage/agentChannelStore';
import { SpawnLog } from '../../src/storage/spawnLog';
import { fakeCli } from '../fakeCli';
import { ALICE, BOB, BOT, OWNER, setup, STRANGER, type TestWorld } from '../fakeDiscord';
import { type FakeMalachite, fakeMalachite, readCard } from '../fakeMalachite';
import { fakeAgent } from '../fakeReplyAgent';

const VIEW = PermissionFlagsBits.ViewChannel;
const MAKES_CHANNELS =
  PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageRoles;
const NOON = Date.UTC(2026, 5, 1, 12);

const channelsSchema = z.array(
  z.object({
    id: z.string(),
    permission_overwrites: z
      .array(z.object({ id: z.string(), type: z.number(), allow: z.string(), deny: z.string() }))
      .default([]),
  }),
);

/** Which middleware asks for which permission. */
const NEEDS = [
  ['needsReminders', 'reminders'],
  ['needsKnowledge', 'knowledge'],
  ['needsStatus', 'status'],
  ['needsAgents', 'agents'],
] as const;

/** A command that does nothing but take what a middleware asks for. */
function taking(middleware: (typeof NEEDS)[number][0]): new () => Command {
  @Declare({ name: middleware.toLowerCase(), description: 'Says that it ran' })
  @Middlewares([middleware])
  class Probe extends Command {
    override async run(ctx: CommandContext): Promise<void> {
      await ctx.write({ content: 'Ran.' });
    }
  }
  return Probe;
}

describe('what people notice of the permissions', () => {
  let world: TestWorld;
  let malachite: FakeMalachite;
  let now: number;

  const start = async (options: Parameters<typeof setup>[0] = {}): Promise<void> => {
    now = NOON;
    malachite = fakeMalachite();
    world = await setup({ malachite: malachite.client, cli: fakeCli().cli, now: () => now, allowed: [], ...options });
    world.model.state.answer = 'Hello.';
  };
  afterEach(async () => {
    world.services.access.stop();
    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
  });

  const person = ({ id }: ApiUser): AccessSubject => ({ kind: 'user', id });
  const staff = (): AccessSubject => ({ kind: 'role', id: world.staffRole.id, guildId: world.guild.id });
  const allow = (subject: AccessSubject, change: AccessChange): Promise<unknown> =>
    world.services.access.save(OWNER.id, subject, change);
  /** Runs a command as someone who has these roles at that moment. */
  const slash = (
    user: ApiUser,
    name: string,
    options: Record<string, string | boolean | ApiUser> = {},
    { roles = [], subcommand }: { roles?: string[]; subcommand?: string } = {},
  ): Promise<DispatchResult> =>
    world.bot.slash({
      name,
      subcommand,
      options,
      user,
      memberRoles: roles.map((id) => ({ id })),
      guildId: world.guild.id,
      channel: world.general,
    });
  const press = (user: ApiUser, customId: string, roles: string[] = []): Promise<DispatchResult> =>
    world.bot.clickButton(customId, {
      user,
      memberRoles: roles.map((id) => ({ id })),
      guildId: world.guild.id,
      channel: world.general,
      allowSyntheticSource: true,
    });
  const said = (): string[] => world.sent().map(({ content }) => content);
  const saysNothing = (result: DispatchResult): void => {
    expect(result.content).toBeUndefined();
    expect(result.messages).toEqual([]);
    expect(result.deferred || result.deferredUpdate).toBe(false);
  };
  const init = async (): Promise<string> => (await world.services.lucy.init(OWNER.id, world.guild.id)).channelId;
  /** Who is let in and who is kept out of a channel by name, as Discord has it. */
  const seenBy = async (channelId: string): Promise<{ letIn: string[]; keptOut: string[] }> => {
    const all = channelsSchema.parse(await world.client.proxy.guilds(world.guild.id).channels.get());
    const { permission_overwrites: overwrites } = all.find(({ id }) => id === channelId) ?? expect.fail('no channel');
    const ids = (field: 'allow' | 'deny'): string[] =>
      overwrites.filter((one) => (BigInt(one[field]) & VIEW) !== 0n).map(({ id }) => id).sort();
    return { letIn: ids('allow'), keptOut: ids('deny') };
  };
  /** The confirm button of a card of the owner's that everyone can see, so that anyone can press it. */
  const publicCard = async (): Promise<string> => {
    const { confirm } = readCard((await slash(OWNER, 'spawn', { task: 'fix it' })).messages[0]);
    await world.client.messages.write(world.general.id, spawnCard(confirm.split(':')[2] ?? '', 'fix it'));
    return confirm;
  };
  /** Makes the model wait until it is let go on, but for its first answers, of which there are `free`. */
  const holdModel = (free: number = 0): { asked: ReturnType<typeof vi.fn>; release: () => void } => {
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const gateway = world.services.model;
    const { complete } = gateway;
    const asked = vi
      .spyOn(gateway, 'complete')
      .mockImplementation(async (messages: ChatMessage[], options?: CompletionOptions): Promise<ModelReply> => {
        if (asked.mock.calls.length > free) await held;
        return complete(messages, options);
      });
    return { asked, release };
  };

  test('a role lets people in while they have it, by mention, by /ask and in the lucy channel', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(staff(), { level: 'member' });
    const lucy = await init();
    const roles = [world.staffRole.id];

    await world.post('hi', { author: STRANGER, mention: true, roles });
    await world.post('hi', { author: STRANGER, channelId: lucy, roles });
    expect((await slash(STRANGER, 'ask', { question: 'hi' }, { roles })).edits.at(-1)?.content).toBe('Hello.');
    expect(said()).toEqual(['Hello.', 'Hello.']);

    // The role was taken away between two messages.
    await world.post('hi', { author: STRANGER, mention: true });
    await world.post('hi', { author: STRANGER, channelId: lucy });
    saysNothing(await slash(STRANGER, 'ask', { question: 'hi' }));
    expect(said()).toHaveLength(2);
    expect(world.model.requests).toHaveLength(3);
  });

  test('a role opens nothing of the owner\'s computer: no command, no button, no tool', async () => {
    await start();
    await allow(staff(), { level: 'member' });
    const roles = [world.staffRole.id];

    for (const [name, options] of [['agents', {}], ['spawn', { task: 'x' }]] as const) {
      expect((await slash(STRANGER, name, options, { roles })).content).toContain('Only the owner of this bot can give');
    }
    const confirm = await publicCard();
    expect((await press(STRANGER, confirm, roles)).content).toContain('Status');
    await world.post('what are the agents doing?', { author: STRANGER, mention: true, roles });
    expect(world.malachiteTools()).toEqual([]);
    expect(malachite.calls()).toEqual([]);
  });

  test('a person\'s own entry decides alone, a block included, whatever roles they have', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(staff(), { level: 'member' });
    const lucy = await init();
    const confirm = await publicCard();
    await allow(person(BOB), { level: 'blocked' });
    const roles = [world.staffRole.id];

    await world.post('hi', { author: BOB, mention: true, roles });
    await world.post('hi', { author: BOB, channelId: lucy, roles });
    saysNothing(await slash(BOB, 'ask', { question: 'hi' }, { roles }));
    saysNothing(await slash(BOB, 'agents', {}, { roles }));
    saysNothing(await press(BOB, confirm, roles));
    // The card is all there is.
    expect(said()).toHaveLength(1);
    expect(world.model.requests).toEqual([]);
  });

  test('a block with an end is a time-out', async () => {
    await start();
    await allow(staff(), { level: 'member' });
    await allow(person(BOB), { level: 'blocked', expiresAt: NOON + 60_000 });
    const roles = [world.staffRole.id];

    now = NOON + 59_999;
    await world.post('hi', { author: BOB, mention: true, roles });
    expect(said()).toEqual([]);
    now = NOON + 60_000;
    await world.post('hi', { author: BOB, mention: true, roles });
    expect(said()).toEqual(['Hello.']);
  });

  test('single permissions open and close single commands and tools', async () => {
    await start();
    await allow(person(ALICE), { level: 'member', granted: ['status'] });
    await allow(person(BOB), { level: 'admin', withheld: ['agents'] });

    for (const user of [ALICE, BOB]) {
      expect((await slash(user, 'agents')).content).toContain('No agent has been started');
      expect((await slash(user, 'spawn', { task: 'x' })).content).toContain('takes the permission "Agents"');
      await world.post('what are the agents doing?', { author: user, mention: true });
      expect(world.malachiteTools().sort()).toEqual(['list_channels', 'list_children', 'mlc']);
    }
    await allow(person(ALICE), { level: 'member', granted: ['status', 'agents'] });
    const { confirm } = readCard((await slash(ALICE, 'spawn', { task: 'fix it' })).messages[0]);
    await press(ALICE, confirm);
    expect(malachite.spawns()).toEqual([{ task: 'fix it' }]);
  });

  test('each needs… middleware asks for its own permission, and says which one is missing', async () => {
    await start({ moreCommands: NEEDS.map(([middleware]) => taking(middleware)) });

    for (const [middleware, permission] of NEEDS) {
      const name = middleware.toLowerCase();
      await allow(person(ALICE), { level: 'admin', withheld: [permission] });
      const refused = await slash(ALICE, name);
      expect(refused.content).toContain(`takes the permission "${PERMISSION_TEXTS[permission].name}"`);
      expect(refused.ephemeral).toBe(true);
      const others = NEEDS.filter(([, other]) => other !== permission).map(([, other]) => other);
      await allow(person(ALICE), { level: 'admin', withheld: others });
      expect((await slash(ALICE, name)).content).toBe('Ran.');
      saysNothing(await slash(STRANGER, name));
    }
  });

  test('a permission that is taken away counts for a button already on the screen', async () => {
    await start();
    await allow(person(BOB), { level: 'admin' });
    const { confirm } = readCard((await slash(BOB, 'spawn', { task: 'fix it' })).messages[0]);

    await allow(person(BOB), { level: 'admin', withheld: ['agents'] });
    expect((await press(BOB, confirm)).followups[0]?.content).toContain('takes the permission "Agents"');
    expect(malachite.spawns()).toEqual([]);
    expect(await world.services.audit.latest(10)).not.toContainEqual(expect.objectContaining({ action: 'started' }));
  });

  test('with REPLY_MODE=agent nobody but the owner gives agents work, whatever an entry says', async () => {
    await start({ replyAgent: fakeAgent().options });
    await allow(person(ALICE), { level: 'member', granted: ['agents', 'status'] });
    await allow(person(BOB), { level: 'admin', granted: ['agents'] });

    for (const user of [ALICE, BOB]) {
      expect((await slash(user, 'spawn', { task: 'x' })).content).toBe('Only the owner of this bot may do that.');
      expect(world.services.gate.judge(user.id, { tool: 'spawn_agent', args: { task: 'x' } }).kind).toBe('refused');
      expect((await slash(user, 'agents')).content).toContain('No agent has been started');
    }
    expect(malachite.calls()).toEqual([]);
    expect((await slash(OWNER, 'spawn', { task: 'x' })).content).toContain('Start a Malachite agent');
  });

  test('access that runs out while someone waits in the queue leaves them unanswered', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(person(ALICE), { level: 'member' });
    await allow(person(BOB), { level: 'member', expiresAt: NOON + 1000 });
    const lucy = await init();
    const { asked, release } = holdModel();
    const queued = vi.spyOn(world.services.lucy.turns, 'take');

    const first = world.post('one', { author: BOB, channelId: lucy });
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    const others = world.post('and me?', { author: ALICE, channelId: lucy });
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    const second = world.post('two', { author: BOB, channelId: lucy });
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(3));
    now = NOON + 1000;
    release();
    await Promise.all([first, others, second]);

    // That is Alice's.
    expect(said()).toEqual(['Hello.']);
    expect(asked).toHaveBeenCalledTimes(2);
    // Not even that the bot is typing.
    expect(world.bot.restCalls(Routes.triggerTyping)).toHaveLength(2);
  });

  test('a message in the queue is answered when its writer still has the role that let them in', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(staff(), { level: 'member' });
    const lucy = await init();
    const { asked, release } = holdModel();
    const queued = vi.spyOn(world.services.lucy.turns, 'take');
    const roles = [world.staffRole.id];
    world.server.join(STRANGER, roles);

    const waiting = [world.post('one', { author: STRANGER, channelId: lucy, roles })];
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    waiting.push(world.post('two', { author: STRANGER, channelId: lucy, roles }));
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(2));
    // Without the role it does not even get in line, so the bot is done with it at once.
    const third = await world.post('three', { author: STRANGER, channelId: lucy });
    expect(world.reactions(third)).toEqual([]);
    release();
    await Promise.all(waiting);

    // The question is what a prompt ends with.
    expect(world.model.prompts.map((prompt) => /(\w+)\s*$/.exec(prompt)?.[1])).toEqual(['one', 'two']);
    expect(said()).toHaveLength(2);
  });

  test('someone removed while the model writes does not get the answer', async () => {
    await start();
    await allow(person(ALICE), { level: 'member' });
    const { asked, release } = holdModel();

    const mention = world.post('hi', { author: ALICE, mention: true });
    const command = slash(ALICE, 'ask', { question: 'hi' });
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    await slash(OWNER, 'access', { who: ALICE }, { subcommand: 'remove' });
    release();
    await mention;

    expect(said()).toEqual([]);
    expect((await command).edits).toEqual([]);
    expect(world.bot.restCalls(Routes.deleteOriginalResponse)).toHaveLength(1);
  });

  describe('someone who loses access while the bot waits for Malachite', () => {
    const WAYS = ['blocked', 'removed', 'run out'] as const;
    /** Ends all that BOB may do, in one of the {@link WAYS}. */
    const lose = async (way: (typeof WAYS)[number]): Promise<void> => {
      if (way === 'blocked') await allow(person(BOB), { level: 'blocked' });
      if (way === 'removed') await slash(OWNER, 'access', { who: BOB }, { subcommand: 'remove' });
      if (way === 'run out') now = NOON + 1000;
    };
    /** The staff channel, which is that of an agent the bot started, as /spawned leaves it. */
    let agentChannel: string;

    beforeEach(async () => {
      const databasePath = join(mkdtempSync(join(tmpdir(), 'people-')), 'bot.db');
      await start({ databasePath });
      agentChannel = world.staff.id;
      const database = await openDatabase(databasePath);
      const channel = { channelId: agentChannel, guildId: world.guild.id, agentName: 'builder' };
      await new AgentChannelStore(database).save({ ...channel, lastMessageId: null });
      await new SpawnLog(database).add('builder', 1);
      await database.close();
      await allow(person(BOB), { level: 'admin', expiresAt: NOON + 1000 });
    });

    /** Has BOB write two messages to the agent, the second of which waits for the first, and does something meanwhile. */
    const writeTwice = async (meanwhile: () => Promise<unknown>): Promise<ReturnType<typeof vi.fn>> => {
      const { promise: held, resolve: release } = Promise.withResolvers<void>();
      const ask = vi.spyOn(malachite.client, 'ask').mockReturnValue(held);
      const forwarded = vi.spyOn(world.services.agentChannels, 'forward');
      const first = world.post('one', { author: BOB, channelId: agentChannel });
      await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
      const second = world.post('two', { author: BOB, channelId: agentChannel });
      await vi.waitFor(() => expect(forwarded).toHaveBeenCalledTimes(2));
      await meanwhile();
      release();
      await Promise.all([first, second]);
      return ask;
    };

    test.each(WAYS)('is told nothing in the channel of an agent: %s', async (way) => {
      const ask = await writeTwice(() => lose(way));

      expect(ask).toHaveBeenCalledTimes(1);
      expect(said()).toEqual([]);
      expect(world.bot.restCalls(Routes.triggerTyping)).toEqual([]);
    });

    test('is told there what is missing, as long as they may still chat', async () => {
      const ask = await writeTwice(() => allow(person(BOB), { level: 'member' }));

      expect(ask).toHaveBeenCalledTimes(1);
      expect(said().at(-1)).toContain('takes the permission "Agents"');
    });

    /** Has BOB ask for the agents, and does something before Malachite says how they are. */
    const askForAgents = async (meanwhile: () => Promise<unknown>): Promise<DispatchResult> => {
      const { promise: held, resolve: release } = Promise.withResolvers<ChildAgent[]>();
      const children = vi.spyOn(malachite.client, 'children').mockReturnValue(held);
      const asking = slash(BOB, 'agents');
      await vi.waitFor(() => expect(children).toHaveBeenCalledTimes(1));
      await meanwhile();
      release([{ name: 'builder', status: 'working' }]);
      return asking;
    };

    test.each(WAYS)('sees nothing of /agents: %s', async (way) => {
      const { edits, followups } = await askForAgents(() => lose(way));

      expect(edits).toEqual([]);
      expect(followups).toEqual([]);
      expect(world.bot.restCalls(Routes.deleteOriginalResponse)).toHaveLength(1);
    });

    test('is told by /agents what is missing, as long as they may still chat', async () => {
      const { edits } = await askForAgents(() => allow(person(BOB), { level: 'member' }));

      expect(edits.map(({ content }) => content)).toEqual([expect.stringContaining('takes the permission "Status"')]);
    });

    /** The confirm button under a call the model proposes to BOB. */
    const proposed = async (): Promise<string> => {
      world.model.state.turns = [[{ name: 'post_message', args: { text: 'go on' } }]];
      await world.post('do it', { author: BOB, mention: true });
      return readCard(world.sent().at(-1)).confirm;
    };

    test.each(WAYS.flatMap((way) => [[way, 'worked'] as const, [way, 'failed'] as const]))(
      'sees nothing of what their button ran: %s, and it %s',
      async (way, outcome) => {
        const confirm = await proposed();
        const { promise: held, resolve, reject } = Promise.withResolvers<ToolResult>();
        const run = vi.spyOn(malachite.client, 'run').mockReturnValue(held);
        const pressed = press(BOB, confirm);
        await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));

        await lose(way);
        if (outcome === 'worked') resolve({ text: 'Posted.', isError: false });
        else reject(new Error('the connection broke'));
        const { edits, followups } = await pressed;

        // The card loses its buttons, which are of no use any more, and says nothing new.
        expect(edits.map(({ content, components }) => ({ content, components }))).toEqual([{ components: [] }]);
        expect(followups).toEqual([]);
        expect(world.model.requests).toHaveLength(1);
      },
    );

    test.each(WAYS)('gets no answer from the model that went on after their button: %s', async (way) => {
      const { asked, release } = holdModel(1);
      vi.spyOn(malachite.client, 'run').mockResolvedValue({ text: 'Posted.', isError: false });
      const pressed = press(BOB, await proposed());
      await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));

      await lose(way);
      release();

      expect((await pressed).followups).toEqual([]);
    });
  });

  test('30 questions at once against a limit of 10 get 10 answers', async () => {
    await start();
    await allow(person(ALICE), { level: 'member', dailyQuestions: 10 });

    await Promise.all(Array.from({ length: 30 }, (_, i) => world.post(`question ${i}`, { author: ALICE, mention: true })));

    const refusals = said().filter((content) => content !== 'Hello.');
    expect(world.model.requests).toHaveLength(10);
    expect(refusals).toHaveLength(20);
    const midnight = Date.UTC(2026, 5, 2) / 1000;
    expect(new Set(refusals)).toEqual(
      new Set([`You may ask me 10 questions a day, and they are used up for today. Ask me again <t:${midnight}:R>.`]),
    );
    expect((await slash(ALICE, 'ask', { question: 'one more' })).edits.at(-1)?.content).toContain('used up for today');

    now = Date.UTC(2026, 5, 2);
    await world.post('good morning', { author: ALICE, mention: true });
    expect(said().at(-1)).toBe('Hello.');
  });

  test('the daily limit starts over at midnight in the time zone of the bot', async () => {
    await start({ timeZone: 'Asia/Tokyo' });
    await allow(person(ALICE), { level: 'member', dailyQuestions: 1 });
    const midnight = Date.UTC(2026, 5, 1, 15);

    for (const question of ['one', 'two']) await world.post(question, { author: ALICE, mention: true });
    now = midnight;
    await world.post('three', { author: ALICE, mention: true });

    expect(said()).toEqual(['Hello.', expect.stringContaining(`<t:${midnight / 1000}:R>`), 'Hello.']);
  });

  test('the owner is never counted out, and tokens are booked to whoever asked', async () => {
    await start();
    await allow(person(ALICE), { level: 'member' });

    for (let i = 0; i < 3; i++) await world.post('hi', { author: OWNER, mention: true });
    await world.post('hi', { author: ALICE, mention: true });

    const used = await world.services.usage.since(1);
    expect(used.map(({ userId, questions }) => [userId, questions])).toEqual([
      [ALICE.id, 1],
      [OWNER.id, 3],
    ]);
    for (const { promptTokens, completionTokens } of used) {
      expect(promptTokens).toBeGreaterThan(100);
      expect(completionTokens).toBeGreaterThan(0);
    }
  });

  test('the lucy channel lets roles in and keeps the blocked out by name', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(staff(), { level: 'member' });
    await allow(person(ALICE), { level: 'member' });
    await allow(person(BOB), { level: 'blocked' });
    // Discord takes no exception for a role that is gone.
    await allow({ kind: 'role', id: '900000000000000777', guildId: world.guild.id }, { level: 'member' });

    const lucy = await init();

    expect(await seenBy(lucy)).toEqual({
      letIn: [BOT, ALICE.id, OWNER.id, world.staffRole.id].sort(),
      keptOut: [world.guild.id, BOB.id].sort(),
    });
  });

  test('when access runs out, the channels follow and what waited for a button is dropped', async () => {
    await start({ botPermissions: MAKES_CHANNELS });
    await allow(staff(), { level: 'member' });
    // The bot looks again after what is left until then by its clock, which stands still here.
    await allow(person(ALICE), { level: 'admin', expiresAt: NOON + 50 });
    await allow(person(BOB), { level: 'blocked', expiresAt: NOON + 50 });
    const lucy = await init();
    const { confirm } = readCard((await slash(ALICE, 'spawn', { task: 'fix it' })).messages[0]);
    const isPending = (): boolean => world.services.gate.isPending(confirm.split(':')[2] ?? '');
    await world.bot.emit('botReady', { username: 'helper' });
    expect((await seenBy(lucy)).letIn).toContain(ALICE.id);
    expect(isPending()).toBe(true);

    now = NOON + 50;

    await vi.waitFor(
      async () =>
        expect(await seenBy(lucy)).toEqual({
          letIn: [BOT, OWNER.id, world.staffRole.id].sort(),
          keptOut: [world.guild.id],
        }),
      { timeout: 10_000, interval: 50 },
    );
    expect(isPending()).toBe(false);
  });

  test('the owner reads roles and blocks in the list too', async () => {
    await start();
    await allow(staff(), { level: 'member' });
    await allow(person(BOB), { level: 'blocked' });
    await allow(person(ALICE), { level: 'admin' });

    const { embedView } = await slash(OWNER, 'access', {}, { subcommand: 'list' });

    expect(embedView?.description?.split('\n')).toEqual([
      '**Admins**',
      `<@${ALICE.id}>: admin`,
      '**Roles**',
      `<@&${world.staffRole.id}>: member`,
      '**Blocked**',
      `<@${BOB.id}>: blocked`,
    ]);
  });
});
