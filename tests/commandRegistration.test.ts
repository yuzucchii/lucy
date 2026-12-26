import { apiError, DiscordErrors } from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import * as commands from '../src/commands';
import { setup, type TestWorld } from './fakeDiscord';

const HOME = '650000000000000001';
const OTHER = '650000000000000002';
const JOINED = '2026-01-01T00:00:00.000Z';

/** Every command the project has, by name. */
const ALL: string[] = Object.values(commands)
  .map((Declared): string => new Declared().name)
  .sort();

const COMMANDS_ROUTE = /\/applications\/[^/]+(?:\/guilds\/(\d+))?\/commands$/;

const bodySchema = z.array(z.looseObject({ name: z.string(), description: z.string() }));
type Uploaded = z.infer<typeof bodySchema>;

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
      else registry.guilds.set(where, body);
      return body;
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
  const names = (uploaded: Uploaded | undefined): string[] => (uploaded ?? []).map((command) => command.name);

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
    expect(said).toHaveBeenCalledWith(expect.stringMatching(`Registered in server "Home" \\(${HOME}\\): /access .*/init`));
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

    expect(said).toHaveBeenCalledWith(`Already registered in server "Home" (${HOME}): /${ALL.join(' /')}`);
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
      { name: 'ask', description: 'Ask' },
      { name: 'soul', description: 'Soul' },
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
    registry.global = [{ name: 'ask', description: 'Ask' }];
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
