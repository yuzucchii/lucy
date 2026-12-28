import { apiError, DiscordErrors } from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import * as commands from '../src/commands';
import * as components from '../src/components';
import { type Handler, handlersIn } from './botHandlers';
import { setup, type TestWorld } from './fakeDiscord';

const HOME = '650000000000000001';
const OTHER = '650000000000000002';
const JOINED = '2026-01-01T00:00:00.000Z';

/** Every command the project has, by name. */
const ALL: string[] = Object.values(commands)
  .map((Declared): string => new Declared().name)
  .sort();

const COMMANDS_ROUTE = /\/applications\/[^/]+(?:\/guilds\/(\d+))?\/commands$/;

const bodySchema = z.array(z.looseObject({ name: z.string(), description: z.string(), type: z.number().default(1) }));
type Uploaded = z.infer<typeof bodySchema>;

/** The ids the fake Discord gives: the server's own number, then one for each command. */
const withIds = (guildId: string, uploaded: Uploaded): Uploaded =>
  uploaded.map((command, i) => ({ ...command, id: `${guildId.slice(-1)}${String(i).padStart(3, '0')}` }));

/** What the fake Discord holds as registered, and every upload it was sent. */
interface Registry {
  /** The commands registered globally. */
  global: Uploaded;
  /** The commands of each server. */
  guilds: Map<string, Uploaded>;
  /** Where each upload went: a server's id, or `global`. */
  uploads: string[];
  /** Makes the upload to a server fail with what Discord answers. */
  refuse: Map<string, Parameters<typeof apiError>[0]>;
}

describe('the index of a folder', () => {
  const classesOf = (handlers: readonly Handler[]): unknown[] => handlers.map(({ handler }) => handler);

  test.each([
    ['commands', commands],
    ['components', components],
  ] as const)('of %s names what each of its files gives to Seyfert, once', async (kind, named) => {
    const found = await handlersIn(kind);
    const listed: unknown[] = Object.values(named);

    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ handler }) => !listed.includes(handler)).map(({ path }) => path)).toEqual([]);
    expect(listed.filter((one) => !classesOf(found).includes(one))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });
});

describe('slash command registration', () => {
  let databasePath: string;
  let world: TestWorld;
  let registry: Registry;

  const scope = (route: string): string => COMMANDS_ROUTE.exec(route)?.[1] ?? 'global';

  /** Starts the bot on the same database and the same Discord as before. */
  const start = async (): Promise<void> => {
    world = await setup({ databasePath });
    world.bot.rest.intercept('GET', COMMANDS_ROUTE, (pending) => {
      const where = scope(pending.route);
      return where === 'global' ? registry.global : (registry.guilds.get(where) ?? []);
    });
    world.bot.rest.intercept('PUT', COMMANDS_ROUTE, (pending) => {
      const where = scope(pending.route);
      const refusal = registry.refuse.get(where);
      if (refusal) apiError(refusal);
      const body = bodySchema.parse(pending.body);
      registry.uploads.push(where);
      if (where === 'global') registry.global = body;
      else registry.guilds.set(where, withIds(where, body));
      return registry.guilds.get(where) ?? body;
    });
  };
  const stop = async (): Promise<void> => {
    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
  };
  const restart = async (): Promise<void> => {
    await stop();
    await start();
  };

  /** Discord names a server the bot is in: while connecting, or when it joins one later. */
  const server = async (
    event: 'RAW_GUILD_CREATE' | 'GUILD_CREATE',
    guildId: string,
    joinedAt: string = JOINED,
  ): Promise<void> => {
    await world.bot.emit(event, { id: guildId, name: 'Home', joined_at: joinedAt, channels: [], roles: [] });
  };
  /** In the order of {@link ALL}: in which order they are uploaded does not matter. */
  const names = (uploaded: Uploaded | undefined): string[] => (uploaded ?? []).map((command) => command.name).sort();

  beforeEach(async () => {
    databasePath = join(mkdtempSync(join(tmpdir(), 'register-')), 'bot.db');
    registry = { global: [], guilds: new Map(), uploads: [], refuse: new Map() };
    await start();
  });
  afterEach(() => stop());

  test('gives each server the bot is in every command, and none globally', async () => {
    const said = vi.spyOn(world.client.logger, 'info');

    await server('RAW_GUILD_CREATE', HOME);
    await server('RAW_GUILD_CREATE', OTHER);

    expect(ALL).toEqual(expect.arrayContaining(['init', 'spawned']));
    expect(names(registry.guilds.get(HOME))).toEqual(ALL);
    expect(names(registry.guilds.get(OTHER))).toEqual(ALL);
    expect(registry.uploads).toEqual([HOME, OTHER]);
    expect(said).toHaveBeenCalledWith(expect.stringMatching(`Registered in server "Home" \\(${HOME}\\): /access, .*/init, `));
  });

  test('gives a server joined later the commands', async () => {
    await server('RAW_GUILD_CREATE', HOME);

    await server('GUILD_CREATE', OTHER);

    expect(names(registry.guilds.get(OTHER))).toEqual(ALL);
    expect(registry.uploads).toEqual([HOME, OTHER]);
  });

  test('uploads nothing again when nothing changed, and still does for a new server', async () => {
    await server('RAW_GUILD_CREATE', HOME);
    await restart();

    await server('RAW_GUILD_CREATE', HOME);
    // As after an outage of Discord.
    await server('GUILD_CREATE', HOME);
    await server('RAW_GUILD_CREATE', OTHER);

    expect(registry.uploads).toEqual([HOME, OTHER]);
  });

  test('says which commands a server already has', async () => {
    await server('RAW_GUILD_CREATE', HOME);
    await restart();
    const said = vi.spyOn(world.client.logger, 'info');

    await server('RAW_GUILD_CREATE', HOME);

    const start = `Already registered in server "Home" (${HOME}): `;
    const line = said.mock.calls.map(([text]) => String(text)).find((text) => text.startsWith(start));
    const listed = line?.slice(start.length).split(', ') ?? [];
    expect(listed.map((name) => name.replace(/^\//, '')).sort()).toEqual(ALL);
    // What is typed has a slash, and an entry of a menu has none.
    expect(listed).toEqual(expect.arrayContaining(['/ask', '/remind', 'Remind me', 'Manage access']));
  });

  describe('how a command is shown', () => {
    const idOf = (guildId: string, name: string, type: number = 1): unknown =>
      registry.guilds.get(guildId)?.find((command) => command.name === name && command.type === type)?.id;
    const mention = (guildId: string | undefined, command: string): string =>
      world.services.registrar.mention(guildId, command);

    test('is as its plain name until the server has it, and outside of a server', async () => {
      expect(mention(HOME, 'remind me')).toBe('/remind me');

      await server('RAW_GUILD_CREATE', HOME);

      expect(mention(OTHER, 'remind me')).toBe('/remind me');
      expect(mention(undefined, 'remind me')).toBe('/remind me');
    });

    test('is so that it can be clicked, with the id it has in that server', async () => {
      await server('RAW_GUILD_CREATE', HOME);
      await server('RAW_GUILD_CREATE', OTHER);

      expect(mention(HOME, 'remind me')).toBe(`</remind me:${String(idOf(HOME, 'remind'))}>`);
      expect(mention(OTHER, 'ask')).toBe(`</ask:${String(idOf(OTHER, 'ask'))}>`);
      expect(idOf(HOME, 'ask')).not.toBe(idOf(OTHER, 'ask'));
    });

    test('is so too after a start at which nothing had to be uploaded, without another request', async () => {
      await server('RAW_GUILD_CREATE', HOME);
      await restart();
      const asked: string[] = [];
      world.bot.rest.intercept('GET', COMMANDS_ROUTE, (pending) => {
        asked.push(pending.route);
        return registry.guilds.get(scope(pending.route)) ?? [];
      });

      await server('RAW_GUILD_CREATE', HOME);

      expect(mention(HOME, 'soul view')).toBe(`</soul view:${String(idOf(HOME, 'soul'))}>`);
      expect(asked).toHaveLength(1);
      expect(registry.uploads).toEqual([HOME]);
    });

    test('never has the id of an entry of a menu, which cannot be typed', async () => {
      await server('RAW_GUILD_CREATE', HOME);

      expect(idOf(HOME, 'Translate', 3)).toBeDefined();
      expect(mention(HOME, 'Translate')).toBe('/Translate');
    });

    test('is its plain name when Discord gave no ids, which the log says and which loses no command', async () => {
      const warned = vi.spyOn(world.client.logger, 'warn');
      world.bot.rest.intercept('PUT', COMMANDS_ROUTE, (pending) => {
        registry.uploads.push(scope(pending.route));
        return [{ name: 'ask' }];
      });

      await server('RAW_GUILD_CREATE', HOME);
      await server('GUILD_CREATE', OTHER);

      expect(registry.uploads).toEqual([HOME, OTHER]);
      expect(mention(HOME, 'ask')).toBe('/ask');
      expect(warned).toHaveBeenCalledWith(expect.stringContaining(`the ids of the commands in server ${HOME}`));
    });
  });

  test('registers again when Discord no longer has what was sent', async () => {
    await server('RAW_GUILD_CREATE', HOME);
    await restart();
    // As when another program using the same token overwrote them.
    registry.guilds.set(
      HOME,
      (registry.guilds.get(HOME) ?? []).filter((command) => command.name !== 'ask'),
    );
    const warned = vi.spyOn(world.client.logger, 'warn');

    await server('RAW_GUILD_CREATE', HOME);

    expect(warned).toHaveBeenCalledWith(`Discord no longer has /ask in server "Home" (${HOME}); registering again.`);
    expect(names(registry.guilds.get(HOME))).toEqual(ALL);
    expect(registry.uploads).toEqual([HOME, HOME]);
  });

  test('uploads again when a command changed', async () => {
    await server('RAW_GUILD_CREATE', HOME);
    await restart();
    const [first] = world.client.commands.values;
    first.description = 'Something new';

    await server('RAW_GUILD_CREATE', HOME);

    expect(registry.uploads).toEqual([HOME, HOME]);
    expect(registry.guilds.get(HOME)?.map((command) => command.description)).toContain('Something new');
  });

  test('uploads again to a server the bot was removed from and added to, also while it was off', async () => {
    await server('RAW_GUILD_CREATE', HOME);
    await restart();

    await server('RAW_GUILD_CREATE', HOME, '2026-02-02T00:00:00.000Z');

    expect(registry.uploads).toEqual([HOME, HOME]);
  });

  test('removes the global copies an earlier version registered', async () => {
    registry.global = [
      { name: 'ask', description: 'Ask', type: 1 },
      { name: 'soul', description: 'Soul', type: 1 },
    ];
    await server('RAW_GUILD_CREATE', HOME);

    await world.bot.emit('botReady', { username: 'helper' });

    expect(registry.global).toEqual([]);
    expect(names(registry.guilds.get(HOME))).toEqual(ALL);
  });

  test('writes nothing globally when nothing is registered there', async () => {
    await world.bot.emit('botReady', { username: 'helper' });

    expect(registry.uploads).toEqual([]);
  });

  test('says so when the bot is in no server, where nothing can be registered', async () => {
    const warned = vi.spyOn(world.client.logger, 'warn');

    // The fake Discord starts the bot in one server.
    await world.bot.emit('botReady', { username: 'helper' });
    expect(warned).not.toHaveBeenCalled();

    await world.client.cache.guilds?.remove(world.guild.id);
    await world.bot.emit('botReady', { username: 'helper' });
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('in no server'));
  });

  test('says so when the global copies cannot be removed', async () => {
    registry.global = [{ name: 'ask', description: 'Ask', type: 1 }];
    registry.refuse.set('global', DiscordErrors.MissingAccess);
    const logged = vi.spyOn(world.client.logger, 'error');

    await world.bot.emit('botReady', { username: 'helper' });

    expect(logged).toHaveBeenCalledWith(expect.stringContaining('may show twice'), expect.anything());
  });

  test('says how to add the applications.commands scope, goes on, and tries again next time', async () => {
    registry.refuse.set(HOME, DiscordErrors.MissingAccess);
    const logged = vi.spyOn(world.client.logger, 'error');

    await server('RAW_GUILD_CREATE', HOME);
    await server('RAW_GUILD_CREATE', OTHER);

    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.[0]).toContain(`server "Home" (${HOME})`);
    expect(logged.mock.calls[0]?.[0]).toContain('applications.commands scope');
    expect(logged.mock.calls[0]?.[0]).toContain('https://discord.com/oauth2/authorize?');
    expect(registry.uploads).toEqual([OTHER]);

    await restart();
    registry.refuse.clear();
    await server('RAW_GUILD_CREATE', HOME);

    expect(names(registry.guilds.get(HOME))).toEqual(ALL);
  });

  test.each([
    [{ status: 400, code: 50035, message: 'Invalid Form Body' }, 'Discord rejected a command'],
    [{ status: 500, code: 0, message: 'Internal Server Error' }, 'the next start tries again'],
  ])('says what Discord answered, and tries again at the next start: %o', async (answer, said) => {
    registry.refuse.set(HOME, answer);
    const logged = vi.spyOn(world.client.logger, 'error');

    await server('RAW_GUILD_CREATE', HOME);

    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining(said),
      expect.stringContaining(`${answer.message} ${answer.code}\n[${answer.status} `),
    );
    expect(registry.uploads).toEqual([]);

    await restart();
    registry.refuse.clear();
    await server('RAW_GUILD_CREATE', HOME);

    expect(registry.uploads).toEqual([HOME]);
    expect(names(registry.guilds.get(HOME))).toEqual(ALL);
  });
});
