import { ChannelType, PermissionFlagsBits } from 'seyfert';
import { describe, expect, test } from 'vitest';
import { NEEDED_PERMISSIONS } from '../../src/discord/invite';
import { readEnv } from '../../src/env';
import { DATA_POLICIES } from '../../src/llm/gateway';
import {
  modelFacts,
  readHere,
  readPart,
  STATUS_COLOURS,
  statusEmbed,
  type StatusReport,
  toDo,
} from '../../src/status';
import { MODELS } from './lookAtStatus';

const { AttachFiles, Connect, ReadMessageHistory, SendMessages, SendMessagesInThreads, ViewChannel } =
  PermissionFlagsBits;
const READ = ViewChannel | ReadMessageHistory;

/** A bot with which everything is all right. */
const GOOD: StatusReport = {
  version: { kind: 'read', value: '2.0.0' },
  startedAt: 1_000,
  timings: { count: 0 },
  today: { kind: 'read', value: { questions: 0, people: 0, tokens: 0 } },
  switches: { webSearch: true, voice: true, profiles: true, agentReplies: false },
  models: MODELS,
  kept: { kind: 'read', value: { messages: 1, channels: 1, notes: 1, reminders: 1, bytes: 1_234_567 } },
  server: { kind: 'read', value: { missing: [], mayChangeRooms: true, agents: [] } },
  here: { canRead: true, canWrite: true, missing: [] },
};

/** What a part of the embed says. */
function partOf(report: Partial<StatusReport>, name: string): string | undefined {
  return statusEmbed('Ada', { ...GOOD, ...report }).data.fields?.find((field) => field.name === name)?.value;
}

describe('what the embed says', () => {
  test('fits into what Discord takes when everything is wrong at once', () => {
    const late = { kind: 'late' } as const;
    const id = '9'.repeat(19);
    const long = `maker/${'x'.repeat(500)}`;
    const embed = statusEmbed('N'.repeat(32), {
      ...GOOD,
      version: late,
      today: late,
      kept: late,
      models: { model: long, fallbacks: Array.from({ length: 30 }, () => long), dataPolicy: 'any', transcribeModel: long },
      timings: { count: 200, medianFirstTextMs: 100_000, medianTotalMs: 100_000, slowestTotalMs: 100_000 },
      malachite: { commandLine: late, tools: late },
      server: {
        kind: 'read',
        value: {
          missing: NEEDED_PERMISSIONS,
          mayChangeRooms: false,
          lucy: { channelId: id, isRight: false },
          agents: Array.from({ length: 50 }, () => ({ channelId: id, isRight: false })),
        },
      },
      here: { canRead: false, canWrite: false, missing: NEEDED_PERMISSIONS },
    }).data;

    const { title = '', description = '', fields = [] } = embed;
    expect(description.length).toBeLessThanOrEqual(4096);
    for (const { name, value } of fields) expect([name, value.length <= 1024]).toEqual([name, true]);
    const whole = [title, description, ...fields.flatMap(({ name, value }) => [name, value])].join('');
    expect(whole.length).toBeLessThanOrEqual(6000);
  });

  test.each([
    [{ count: 0 }, 'Nothing has been asked since I started.'],
    [
      { count: 1, medianTotalMs: 1_240, slowestTotalMs: 1_240 },
      'A typical answer is done after 1.2 s. The only one so far took 1.2 s.',
    ],
    [
      { count: 9, medianFirstTextMs: 940, medianTotalMs: 3_000, slowestTotalMs: 14_060 },
      'A typical answer begins after 0.9 s and is done after 3.0 s. The slowest of the latest 9 took 14.1 s.',
    ],
  ])('gives the times of %j in seconds', (timings, line) => {
    expect(partOf({ timings }, 'Answers')?.split('\n').at(-1)).toBe(line);
  });

  test('counts one thing as one, and tokens that no question took', () => {
    expect(partOf({}, 'What I keep')).toBe(
      '1 message from 1 channel\n1 note about servers, 1 open reminder\nDatabase: 1.2 MB',
    );
    const used = { questions: 0, people: 0, tokens: 1_500 };
    expect(partOf({ today: { kind: 'read', value: used } }, 'Today')).toBe('0 questions from 0 people, 1,500 tokens');
  });

  test('has other words for each data policy, and says when no model stands in', () => {
    const said = DATA_POLICIES.map((dataPolicy) => partOf({ models: { ...MODELS, dataPolicy } }, 'Switched on'));
    expect(new Set(said).size).toBe(DATA_POLICIES.length);
    expect(partOf({ models: { ...MODELS, fallbacks: [] } }, 'Answers')).toContain('`fake/quick`, none stands in for it');
  });

  test('has the name alone as its title when the version cannot be read', () => {
    const { title, description, color } = statusEmbed('Ada', { ...GOOD, version: { kind: 'failed' } }).data;

    expect([title, color]).toEqual(['Ada', STATUS_COLOURS.toDo]);
    expect(description).toContain('Version: could not be read');
  });
});

describe('what is to be done', () => {
  test('is nothing when everything is all right', () => {
    expect(toDo(GOOD)).toEqual([]);
    expect(statusEmbed('Ada', GOOD).data.color).toBe(STATUS_COLOURS.good);
  });

  test('is one line for all that could not be read', () => {
    expect(toDo({ ...GOOD, today: { kind: 'late' }, kept: { kind: 'failed' } })).toEqual([
      'I could not read what was used today and what I keep. My log says why.',
    ]);
  });

  test('names of Malachite what does not answer', () => {
    const answers = { kind: 'read', value: true } as const;
    const malachite = { commandLine: answers, tools: { kind: 'late' } } as const;

    expect(toDo({ ...GOOD, malachite })).toEqual([expect.stringMatching(/^Malachite's tools do not answer\. Start/)]);
    expect(toDo({ ...GOOD, malachite: { commandLine: answers, tools: answers } })).toEqual([]);
  });
});

describe('whether the bot can read and write in a channel', () => {
  const names = (permissions: bigint, type: ChannelType): string[] =>
    readHere({ permissions, type }).missing.map(({ name }) => name);

  test('goes by what the kind of the channel takes', () => {
    expect(names(READ | SendMessages, ChannelType.GuildText)).toEqual([]);
    expect(names(READ | SendMessages, ChannelType.PublicThread)).toEqual(['Send Messages in Threads']);
    expect(names(READ | SendMessagesInThreads, ChannelType.PrivateThread)).toEqual([]);
    expect(names(READ | SendMessages, ChannelType.GuildVoice)).toEqual(['Connect']);
    expect(names(READ | SendMessages | Connect, ChannelType.GuildVoice)).toEqual([]);
  });

  test('is neither without View Channels, and both for an administrator', () => {
    const { GuildText: type } = ChannelType;
    expect(readHere({ permissions: ReadMessageHistory | SendMessages, type })).toMatchObject({
      canRead: false,
      canWrite: false,
    });
    expect(readHere({ permissions: ViewChannel | SendMessages, type })).toMatchObject({ canRead: false, canWrite: true });
    expect(readHere({ permissions: PermissionFlagsBits.Administrator, type }).missing).toEqual([]);
    // What the channel does not take for reading and writing is not named.
    expect(names((READ | SendMessages) & ~AttachFiles, type)).toEqual([]);
  });
});

test('a part that fails in the middle of being read does not reject, not even when it throws at once', async () => {
  const told: unknown[] = [];
  const part = await readPart(
    'the moon',
    (): Promise<never> => {
      throw new Error('clouds');
    },
    (message, error) => told.push(message, error),
  );

  expect(part).toEqual({ kind: 'failed' });
  expect(told).toEqual(['Could not read the moon for /status:', new Error('clouds')]);
});

test('what is told of the models comes from the settings and holds no key', () => {
  const env = readEnv({
    DISCORD_API_KEY: 'plain-discord-key',
    AI_GATEWAY_API_KEY: 'plain-gateway-key',
    MODEL_ID: 'maker/one',
    MODEL_FALLBACKS: 'maker/two, maker/three',
    TRANSCRIBE_MODEL_ID: 'off',
    DATA_POLICY: 'any',
  });

  expect(modelFacts(env)).toEqual({ model: 'maker/one', fallbacks: ['maker/two', 'maker/three'], dataPolicy: 'any' });
});
