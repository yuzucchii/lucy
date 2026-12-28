import { Routes } from '@slipher/testing';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MessageFlags, PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { BOT_PERMISSIONS } from '../../src/discord/invite';
import { MlcCli } from '../../src/malachite/cli';
import { Malachite } from '../../src/malachite/client';
import { PART_MS, STATUS_COLOURS } from '../../src/status';
import { ALICE, BOB, OWNER, setup, type SetupOptions, STRANGER, type TestWorld } from '../fakeDiscord';
import { type FakeMcpServer, fakeMcpServer } from '../fakeMcpServer';
import { TIMERS, timeOf } from '../answer/time';
import { lookAtStatus, MODELS } from './lookAtStatus';

/** What Discord waits for an answer. */
const DISCORD_MS = 3_000;
const { version } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'package.json'), 'utf8')));

/** What has to be ended after a test, latest first. */
const open: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of open.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});

/** Starts a bot that has every permission it needs, unless told otherwise. */
async function begin(options: SetupOptions = {}): Promise<TestWorld> {
  const world = await setup({ botPermissions: BOT_PERMISSIONS, models: MODELS, ...options });
  open.push(world.close);
  return world;
}

/** Keeps what the bot writes into its log as an error. */
function errorsOf(world: TestWorld): string[] {
  const errors: string[] = [];
  vi.spyOn(world.client.logger, 'error').mockImplementation((...said: unknown[]): void => {
    errors.push(said.map(String).join(' '));
  });
  return errors;
}

/** A command line whose program is this shell script. */
function scripted(script: string): MlcCli {
  return new MlcCli({ command: '/bin/sh', commandArgs: ['-c', script], env: {}, timeoutMs: 5_000 });
}

async function mcpServer(): Promise<FakeMcpServer> {
  const server = await fakeMcpServer();
  open.push(server.close);
  return server;
}

/** The address of a server that takes every request and answers none. */
async function silentServer(): Promise<string> {
  const server: Server = createServer((): void => undefined);
  await new Promise<void>((done: () => void): void => void server.listen(0, '127.0.0.1', done));
  open.push(async (): Promise<void> => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return `http://127.0.0.1:${port}/mcp`;
}

/** Changes the database behind the bot's back. */
function meddle({ databasePath }: TestWorld, statement: string): void {
  const database = new DatabaseSync(databasePath);
  database.exec(statement);
  database.close();
}

describe('/status of a new bot', () => {
  test('is green, says that nothing is to be done and shows every part', async () => {
    const now = Date.UTC(2026, 11, 27, 12);
    const world = await begin({ now: () => now });

    const status = await lookAtStatus(world);

    expect(status.title).toBe(`helper ${version}`);
    expect(status.color).toBe(STATUS_COLOURS.good);
    expect(status.description).toBe(`✅ Everything is all right.\n\nRunning since <t:${now / 1000}:R>`);
    const { 'What I keep': kept, ...parts } = status.parts;
    expect(kept).toMatch(
      /^0 messages from 0 channels\n0 notes about servers, 0 open reminders\nDatabase: \d+(\.\d)? MB$/,
    );
    expect(parts).toEqual({
      Answers: [
        'The model answers you and everyone else who may ask.',
        'Model: `fake/quick`, when it fails `fake/spare`',
        'Nothing has been asked since I started.',
      ].join('\n'),
      Today: 'Nobody has asked anything yet.',
      'Switched on': [
        'Web search: off',
        'Voice messages: off',
        'Notes about people: on',
        'The providers of the models must promise not to train on what I send. They may keep it for a while.',
      ].join('\n'),
      'This server': [
        'Permissions: I have all I need',
        'This channel: I can read and write here',
        'No channel where I answer without a mention. /init makes one.',
      ].join('\n'),
    });
    expect(status.tookMs).toBeLessThan(DISCORD_MS);
  });

  test('leaves Malachite out when there is no program for it, and says nothing of it in the log', async () => {
    const world = await begin({ cli: new MlcCli({ command: '/no/such/program', env: {} }) });
    const errors = errorsOf(world);

    const { parts, color } = await lookAtStatus(world);

    expect(parts).not.toHaveProperty('Malachite');
    expect(color).toBe(STATUS_COLOURS.good);
    expect(errors).toEqual([]);
  });

  test('leaves out what it was not told about the models', async () => {
    const world = await begin({ models: undefined });

    const { text } = await lookAtStatus(world);

    expect(text).not.toContain('Model:');
    expect(text).not.toContain('providers');
  });
});

describe('/status of a busy bot with everything switched on', () => {
  test('counts what was asked and what is kept, and names what is on', async () => {
    const server = await mcpServer();
    const world = await begin({
      botPermissions: BOT_PERMISSIONS,
      malachite: new Malachite({ url: server.url }),
      cli: scripted('test "$0" = status'),
      webSearch: true,
      transcribe: async (): Promise<string> => 'hello',
    });
    await world.as(OWNER).run('init');
    world.model.state.usage = { prompt: 1_000, completion: 200 };
    await world.post('one', { author: ALICE, mention: true });
    await world.post('two', { author: ALICE, mention: true });
    await world.post('three', { author: BOB, mention: true });
    for (const [totalMs, firstTextMs] of [[2_000, 500], [4_000, 900], [14_000, 1_300]] as const) {
      world.services.timings.add({ totalMs, firstTextMs, contextMs: 1, toolCalls: 0 });
    }

    const status = await lookAtStatus(world);

    expect(status.color).toBe(STATUS_COLOURS.good);
    expect(status.parts['Answers']).toMatch(
      /A typical answer begins after \d+\.\d s and is done after \d+\.\d s\. The slowest of the latest \d+ took 14\.0 s\.$/,
    );
    expect(status.parts['Today']).toBe('3 questions from 2 people, 3,600 tokens');
    expect(status.parts['Switched on']).toContain('Web search: on\nVoice messages: on, heard by `fake/ears`');
    expect(status.parts['Malachite']).toBe('Command line: answers\nTools: answers');
    // The three questions and the message from before the bot came.
    expect(status.parts['What I keep']).toContain('4 messages from 1 channel\n');
    const lucy = /<#(\d+)>: the right people see it/.exec(status.parts['This server'] ?? '')?.[1];
    expect(await world.services.lucy.isLucy(lucy ?? '')).toBe(true);
    expect(status.tookMs).toBeLessThan(DISCORD_MS);
  });

  test('says that the Malachite agent answers the owner when it does', async () => {
    const world = await begin({ replyAgent: { agentId: 'ag_test', command: '/bin/false', env: {}, replyMinutes: 1 } });

    const { parts } = await lookAtStatus(world);

    expect(parts['Answers']).toMatch(/^My Malachite agent answers you, the model everyone else\.\n/);
  });
});

describe('/status when something does not answer', () => {
  test('comes in time when Malachite never answers, and costs no other part', async () => {
    const world = await begin({
      malachite: new Malachite({ url: await silentServer(), token: 'plain-secret-token' }),
      cli: scripted('exec sleep 5'),
    });
    const errors = errorsOf(world);
    vi.useFakeTimers(TIMERS);

    const looking = lookAtStatus(world);
    await timeOf(looking, 100);
    const status = await looking;

    expect(status.tookMs).toBeGreaterThanOrEqual(PART_MS);
    expect(status.tookMs).toBeLessThan(DISCORD_MS);
    expect(status.color).toBe(STATUS_COLOURS.toDo);
    expect(status.parts['Malachite']).toBe(
      'Command line: could not be read, no answer in time\nTools: could not be read, no answer in time',
    );
    expect(status.description).toContain(
      "⚠️ **To do**\n- Malachite's command line and tools do not answer. Start Malachite; if it runs already, `npm run malachite:check` shows what is wrong.\n\nRunning since",
    );
    expect(status.parts['What I keep']).toContain('0 messages');
    expect(status.parts['This server']).toContain('I have all I need');
    expect(errors).toEqual([
      'Could not read the command line of Malachite for /status: No answer within 2 seconds.',
      'Could not read the tools of Malachite for /status: No answer within 2 seconds.',
    ]);
  });

  test('says so when Malachite fails, and shows neither its address, nor a key, nor what it printed', async () => {
    const world = await begin({
      malachite: new Malachite({ url: 'http://127.0.0.1:9/mcp', token: 'plain-secret-token' }),
      cli: scripted('echo "no daemon at /home/me/socket"; exit 1'),
    });
    const errors = errorsOf(world);

    const { parts, text } = await lookAtStatus(world);

    expect(parts['Malachite']).toBe('Command line: could not be read, it failed\nTools: could not be read, it failed');
    expect(`${text}\n${errors.join('\n')}`).not.toMatch(/127\.0\.0\.1|plain-secret|\/home|socket/);
    expect(errors).toHaveLength(2);
  });

  test('names a missing program when a connection to Malachite is set up', async () => {
    const server = await mcpServer();
    const world = await begin({
      malachite: new Malachite({ url: server.url }),
      cli: new MlcCli({ command: '/no/such/program', env: {} }),
    });
    const errors = errorsOf(world);

    const { parts, description } = await lookAtStatus(world);

    expect(parts['Malachite']).toBe('Command line: could not be read, it failed\nTools: answers');
    expect(description).toContain("Malachite's command line does not answer.");
    expect(errors.join()).toContain('Set MALACHITE_MLC_PATH');
  });

  test.each([
    ['usage_days', 'Today', 'what was used today', '0 messages from 0 channels'],
    ['reminders', 'What I keep', 'what I keep', 'Nobody has asked anything yet.'],
  ])('loses only one part when the table %s cannot be read', async (table, part, called, other) => {
    const world = await begin();
    const errors = errorsOf(world);
    meddle(world, `DROP TABLE ${table}`);

    const status = await lookAtStatus(world);

    expect(status.parts[part]).toBe('could not be read');
    expect(status.color).toBe(STATUS_COLOURS.toDo);
    expect(status.description).toContain(`- I could not read ${called}. My log says why.`);
    expect(status.text).toContain(other);
    expect(status.text.match(/could not be read/g)).toHaveLength(1);
    expect(status.tookMs).toBeLessThan(DISCORD_MS);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(table);
  });

  test('says what Discord sends along when it does not say more about the server', async () => {
    const world = await begin();
    const errors = errorsOf(world);
    world.bot.rest.fail(Routes.fetchRoles, { status: 500, code: 0, message: 'broken' });

    const { parts, description } = await lookAtStatus(world);

    expect(parts['This server']).toBe(
      'Permissions and private channels: could not be read\nThis channel: I can read and write here',
    );
    expect(description).toContain('- I could not read how I stand in this server. My log says why.');
    expect(errors).toHaveLength(1);
  });
});

describe('/status when permissions are missing', () => {
  test('names each with what it is for, and says where to switch them on', async () => {
    const { EmbedLinks, AttachFiles } = PermissionFlagsBits;
    const world = await begin({ botPermissions: BOT_PERMISSIONS & ~(EmbedLinks | AttachFiles) });

    const status = await lookAtStatus(world);

    expect(status.color).toBe(STATUS_COLOURS.toDo);
    expect(status.description).toContain(
      '- I lack Embed Links and Attach Files. Switch that on for my role in Server Settings, under Roles.\n',
    );
    expect(status.parts['Permissions I lack, and what for']).toMatch(
      /^- \*\*Embed Links\*\*: show .*\n- \*\*Attach Files\*\*: send .*$/,
    );
    expect(status.parts['This server']).toMatch(/^This channel: I can read and write here\n/);
    expect(status.tookMs).toBeLessThan(DISCORD_MS);
  });

  test('says that it cannot write in this very channel, and where to change that', async () => {
    const world = await begin();

    const status = await lookAtStatus(world, { permissions: BOT_PERMISSIONS & ~PermissionFlagsBits.SendMessages });

    expect(status.color).toBe(STATUS_COLOURS.toDo);
    expect(status.parts['This server']).toContain('Permissions: I have all I need\nThis channel: I can read here, but not write');
    expect(status.description).toContain(
      "- In this channel I lack Send Messages. Allow my role that in the channel's settings, under Permissions.\n",
    );
  });

  test('says once what the whole server lacks', async () => {
    const without = BOT_PERMISSIONS & ~PermissionFlagsBits.SendMessages;
    const world = await begin({ botPermissions: without });

    const { description, parts } = await lookAtStatus(world, { permissions: without });

    expect(description.match(/Send Messages(?! in)/g)).toHaveLength(1);
    expect(parts['This server']).toContain('I can read here, but not write');
  });
});

describe('who gets /status', () => {
  test('is the owner alone, who alone sees the answer', async () => {
    const world = await begin({ allowed: [[ALICE, 'member'], [BOB, 'admin']] });
    const read = vi.spyOn(world.services.status, 'read');

    for (const user of [ALICE, BOB]) {
      const result = await world.as(user).run('status');
      expect(result.messages).toHaveLength(1);
      expect(result.content).toBe('Only the owner of this bot may do that.');
      expect(result.edits).toEqual([]);
    }
    const nothing = await world.as(STRANGER).run('status');
    expect([nothing.messages, nothing.edits]).toEqual([[], []]);
    expect(read).not.toHaveBeenCalled();

    await world.as(OWNER).run('status');
    const [seen] = world.as(OWNER).sees().slice(-1);
    expect(seen?.embeds[0]?.title).toBe(`helper ${version}`);
    expect((seen?.flags ?? 0) & MessageFlags.Ephemeral).toBeTruthy();
    expect(world.as(ALICE).sees().flatMap(({ embeds }) => embeds)).toEqual([]);
  });

  test('is checked by what gathers it as well', async () => {
    const world = await begin();

    await expect(
      world.services.status.read(BOB.id, world.guild.id, { permissions: BOT_PERMISSIONS, type: 0 }),
    ).rejects.toThrow('Only the owner');
  });
});
