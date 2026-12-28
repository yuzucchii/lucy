import { defineRoute, Routes } from '@slipher/testing';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { BOT_PERMISSIONS, inviteUrl } from '../src/discord/invite';
import { NO_MENTIONS } from '../src/discord/reply';
import { OWNER, setup, type SetupOptions, type TestWorld } from './fakeDiscord';

/** All that a host can switch on and the first texts depend on. */
const EVERYTHING: SetupOptions = {
  botPermissions: BOT_PERMISSIONS,
  webSearch: true,
  transcribe: async () => 'hello',
};
const CAN_INIT = PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels;
const JOINED = '2026-01-01T00:00:00.000Z';
const LATER = '2026-02-02T00:00:00.000Z';
const DOWN = { status: 503, code: 0, message: 'Service Unavailable' };
/** Where the bot registers the slash commands of a server. */
const REGISTER = defineRoute<unknown, unknown>()({
  method: 'PUT',
  route: '/applications/:applicationId/guilds/:guildId/commands',
});

let world: TestWorld;

const begin = async (options: SetupOptions = EVERYTHING): Promise<void> => {
  world = await setup(options);
};

afterEach(async () => {
  vi.restoreAllMocks();
  await world.close();
});

describe('the introduction in the channel /init makes', () => {
  /** Runs `/init` as the owner, and gives the channel and the answer. */
  const init = async (): Promise<{ channelId: string; answer: string }> => {
    const { edits } = await world.as(OWNER).run('init');
    const answer = edits.at(-1)?.content ?? '';
    return { answer, channelId: /<#(\d+)>/.exec(answer)?.[1] ?? expect.fail(`There is no channel: ${answer}`) };
  };
  const texts = (channelId: string): string[] => world.shown(channelId).map(({ content }) => content);
  /** The questions an introduction gives as examples. */
  const examples = (text: string | undefined): string[] => text?.match(/^- .*$/gm) ?? [];

  test('says who the bot is, how to ask and what, with web search and voice messages switched on', async () => {
    await begin();

    const { channelId, answer } = await init();

    expect(texts(channelId)).toEqual([
      [
        "Hi, I'm helper.",
        'Everyone who was let into this channel can simply write here, and I answer without a mention.',
        '',
        'Things people ask me:',
        '- “What did we decide about the trip?”',
        '- “Remind me tomorrow at 9 to call mum”',
        '- “Will it rain in Hamburg tomorrow?”',
        '- “How do I get wax out of a tablecloth?”, spoken as a voice message',
        '',
        '`/help` shows the rest, and `/profile view` what I have noted about you.',
      ].join('\n'),
    ]);
    expect(answer).toBe(
      `<#${channelId}> is made. Whoever may use the bot writes there and gets an answer, no mention needed.`,
    );
  });

  test('has other examples in place of what is switched off', async () => {
    await begin({ botPermissions: CAN_INIT });

    const { channelId } = await init();

    expect(texts(channelId)).toEqual([
      [
        "Hi, I'm helper.",
        'Everyone who was let into this channel can simply write here, and I answer without a mention.',
        '',
        'Things people ask me:',
        '- “What did we decide about the trip?”',
        '- “Remind me tomorrow at 9 to call mum”',
        '- “What can I cook with eggs, rice and spinach?”',
        '- “Help me word an invitation to a birthday party”',
        '',
        '`/help` shows the rest, and `/profile view` what I have noted about you.',
      ].join('\n'),
    ]);
  });

  test.each<[string, SetupOptions, boolean, boolean]>([
    ['web search', { webSearch: true }, true, false],
    ['voice messages', { transcribe: EVERYTHING.transcribe }, false, true],
  ])('has four examples with only %s switched on', async (_, options, web, voice) => {
    await begin({ botPermissions: CAN_INIT, ...options });

    const { channelId } = await init();
    const shown = examples(texts(channelId)[0]);

    expect(shown).toHaveLength(4);
    expect(shown.some((example) => example.includes('rain'))).toBe(web);
    expect(shown.some((example) => example.includes('voice message'))).toBe(voice);
  });

  test('has the name the bot has in Discord, and pings nobody', async () => {
    await begin();
    Object.assign(world.client.me, { globalName: 'Ada' });

    await init();

    const [said, ...more] = world.sent();
    expect(more).toEqual([]);
    expect(said?.content).toMatch(/^Hi, I'm Ada\.\n/);
    expect(said?.allowed_mentions).toEqual(NO_MENTIONS);
  });

  test('comes once, also when /init is run again and after a restart', async () => {
    await begin();
    const { channelId } = await init();
    const before = texts(channelId);
    expect(before).toHaveLength(1);

    expect((await init()).answer).toContain('is there already');
    await world.restart();
    expect((await init()).channelId).toBe(channelId);

    expect(texts(channelId)).toEqual(before);
  });

  test('is missing when Discord does not take it, which /init says, and is not made up for later', async () => {
    await begin();
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.bot.rest.fail(Routes.createMessage, DOWN);

    const { channelId, answer } = await init();

    expect(answer).toBe(
      `<#${channelId}> is made. Whoever may use the bot writes there and gets an answer, no mention needed.\n` +
        'My introduction is missing there: Discord did not take it. The log says why.',
    );
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      `Could not post the introduction in channel ${channelId}:`,
      expect.any(Error),
    );
    await world.restart();
    expect((await init()).answer).not.toContain('introduction');
    expect(texts(channelId)).toEqual([]);
  });
});

describe('a server the bot is new in', () => {
  const STEPS = [
    '1. `/init` makes a private channel where I answer without being mentioned.',
    "2. `/access add` lets people use me: I don't answer anyone you haven't added.",
    '3. `/know add` teaches me a fact about the server, such as the wifi password, so that I can answer with it.',
  ];
  const STEPS_LOGGED =
    '/init makes a private channel where I answer without being mentioned; ' +
    "/access add lets people use me: I don't answer anyone you haven't added; " +
    '/know add teaches me a fact about the server, such as the wifi password, so that I can answer with it.';

  /** Discord names the server: while the bot connects, or later when it joins or the server is back. */
  const named = async (
    event: 'RAW_GUILD_CREATE' | 'GUILD_CREATE',
    { joinedAt = JOINED, name = 'Home' }: { joinedAt?: string; name?: string } = {},
  ): Promise<void> => {
    const server = { id: world.guild.id, name, joined_at: joinedAt, unavailable: false, channels: [], roles: [] };
    await world.bot.emit(event, server, { updateCache: false });
  };
  const told = (): string[] => world.direct(OWNER.id).map(({ content }) => content);
  const warnings = (): MockInstance<TestWorld['client']['logger']['warn']> =>
    vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);
  const uploads = (): number => world.bot.restCalls(REGISTER).length;

  test('has its owner told the next three steps when the bot joins it', async () => {
    await begin();
    const warned = warnings();

    await named('GUILD_CREATE');

    expect(told()).toEqual([
      ["I'm now in `Home`. Three steps there, and people can start asking me things:", ...STEPS].join('\n'),
    ]);
    expect(world.sent()[0]?.allowed_mentions).toEqual(NO_MENTIONS);
    expect(warned).not.toHaveBeenCalled();
  });

  test('has its owner told what the bot lacks there, and what for', async () => {
    await begin({});

    await named('GUILD_CREATE');

    expect(told()).toEqual([
      [
        "I'm now in `Home`. Three steps there, and people can start asking me things:",
        ...STEPS,
        '',
        'I was not given all the permissions I need there:',
        '- **Send Messages**: I need it to answer and send reminders.',
        '- **Send Messages in Threads**: I need it to do the same in threads.',
        '- **Embed Links**: I need it to show a preview of the pages I link to.',
        '- **Attach Files**: I need it to send as a file what is too long for a message.',
        '- **Add Reactions**: I need it to answer with an emoji, and mark a message that has to wait.',
        '- **Connect**: I need it to read the text chat of voice channels; I never join a call.',
        '- **Manage Channels**: I need it to make my private channel with /init and those of the agents with /spawned.',
        '- **Manage Roles**: I need it to show those channels only to the people you let in.',
        '- **Manage Webhooks**: I need it to post what agents say under their own names.',
        `Switch them on for my role in the server settings, or add me again with this link: <${inviteUrl(world.client.applicationId)}>`,
      ].join('\n'),
    ]);
  });

  test('has its owner told at the first start when the bot was added before it, and not at the next ones', async () => {
    await begin();
    await world.restart();
    expect(told()).toEqual([]);

    await world.server.announce();
    expect(told()).toHaveLength(1);

    await world.restart();
    await world.server.announce();
    expect(told()).toHaveLength(1);
  });

  test('is no longer new after an outage, nor when the commands have changed', async () => {
    await begin();
    await named('GUILD_CREATE');
    expect(uploads()).toBe(1);

    await named('GUILD_CREATE');
    expect(uploads()).toBe(1);
    const [command] = world.client.commands.values;
    command.description = 'Something new';
    await named('RAW_GUILD_CREATE');

    expect(uploads()).toBe(2);
    expect(told()).toHaveLength(1);
  });

  test.each(['GUILD_CREATE', 'RAW_GUILD_CREATE'] as const)(
    'is new again once the bot was removed and added again (%s)',
    async (event) => {
      await begin();
      await named('GUILD_CREATE');

      await named(event, { joinedAt: LATER });

      expect(told()).toHaveLength(2);
    },
  );

  test('is new only once when Discord names it twice at the same time', async () => {
    await begin();

    await Promise.all([named('GUILD_CREATE'), named('GUILD_CREATE')]);

    expect(told()).toHaveLength(1);
  });

  test('has nothing in its name that Discord would show as anything but text', async () => {
    await begin();

    await named('GUILD_CREATE', { name: '**a** `b` <@800000000000000001> [c](https://example.com)' });

    expect(told()[0]?.split('\n')[0]).toBe(
      "I'm now in `**a** 'b' <@800000000000000001> [c](https://example.com)`. Three steps there, and people can start asking me things:",
    );
  });

  test('has the log say it when the owner takes no direct messages', async () => {
    await begin({ botPermissions: BOT_PERMISSIONS & ~PermissionFlagsBits.AddReactions });
    const warned = warnings();
    const failed = vi.spyOn(world.client.logger, 'error');
    world.server.closeDirect(OWNER);

    await named('GUILD_CREATE');

    const server = `server "Home" (${world.guild.id})`;
    expect(warned.mock.calls).toEqual([
      [
        `I was added to ${server}. My direct message with the next steps did not reach the owner. They are: ${STEPS_LOGGED}`,
      ],
      [
        `In ${server} I lack these permissions: Add Reactions (to answer with an emoji, and mark a message that has to wait). Give them to my role, or add me again: ${inviteUrl(world.client.applicationId)}`,
      ],
    ]);
    expect(failed).not.toHaveBeenCalled();
    expect(uploads()).toBe(1);
  });

  test('has the log say it when there is no owner, and what to do about that', async () => {
    await begin({ ...EVERYTHING, ownerId: undefined });
    const warned = warnings();

    await named('GUILD_CREATE');

    expect(warned.mock.calls).toEqual([
      [
        `I was added to server "Home" (${world.guild.id}). There is no owner to tell, and only the owner can take the next steps: set DISCORD_OWNER_ID and restart me. They are: ${STEPS_LOGGED}`,
      ],
    ]);
    expect(world.sent()).toEqual([]);
  });

  test('has the log say what went wrong, too, when Discord does not take the message', async () => {
    await begin();
    const warned = warnings();
    const failed = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    world.bot.rest.fail(Routes.createMessage, DOWN);

    await named('GUILD_CREATE');

    expect(failed).toHaveBeenCalledExactlyOnceWith('Could not send the owner a direct message:', expect.any(Error));
    expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(STEPS_LOGGED));
    expect(uploads()).toBe(1);
  });

  test('has its owner told the steps also when nobody knows what the bot may do there', async () => {
    await begin();
    const warned = warnings();
    world.bot.rest.fail(Routes.fetchRoles, DOWN);

    await named('GUILD_CREATE');

    expect(told()).toEqual([expect.stringContaining(STEPS.join('\n'))]);
    expect(told()[0]).not.toContain('permissions');
    expect(warned).toHaveBeenCalledExactlyOnceWith(
      `Could not look up which permissions I have in server "Home" (${world.guild.id}):`,
      expect.any(Error),
    );
  });

  test('has its owner told only once the commands are there, for without them no step can be taken', async () => {
    await begin();
    const refused = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    let isRefusing = true;
    world.bot.rest.fail(REGISTER, DOWN, { when: () => isRefusing });

    await named('GUILD_CREATE');
    expect(refused).toHaveBeenCalledOnce();
    expect(told()).toEqual([]);

    isRefusing = false;
    await named('RAW_GUILD_CREATE');
    expect(told()).toHaveLength(1);
  });

  test('is left alone while Discord cannot reach it', async () => {
    await begin();
    // The mock says that it cannot keep what this event tells.
    vi.spyOn(console, 'warn').mockReturnValue(undefined);

    await world.bot.emit('RAW_GUILD_CREATE', { id: world.guild.id, unavailable: true });

    expect(told()).toEqual([]);
  });
});
