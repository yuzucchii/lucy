import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { parseEnv } from 'node:util';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { readEnv } from '../src/env';
import { checkApplication } from '../src/setup/discordApplication';
import { withSettings } from '../src/setup/envFile';
import { checkGatewayKey } from '../src/setup/gatewayAccount';
import { runSetup } from '../src/setup/run';
import { askWeb, plain, type WebRequest } from '../src/webAnswer';

const TOKEN = 'fake-Qx7vRk2ZpW.bot.tG9uYsLm4e';
const NEW_TOKEN = 'fake-Jd3nHc8TfB.bot.wE5rVoKi1a';
const GATEWAY_KEY = 'fake-gw-U6yMzXb0Sq9PjDhN';
const SECRETS = [TOKEN, NEW_TOKEN, GATEWAY_KEY];
const APPLICATION = '700000000000000001';
const OWNER = '800000000000000003';
const ALICE = '800000000000000001';
const EXAMPLE = resolve(__dirname, '..', '.env.example');
const CTRL_C = '\x03';
const ENTER = '';

/** Everything any run of this file wrote to its terminal. */
const written: string[] = [];
let folder: string;

beforeEach((): void => {
  folder = mkdtempSync(join(tmpdir(), 'chatbot-setup-'));
  copyFileSync(EXAMPLE, join(folder, '.env.example'));
});
afterEach((): void => rmSync(folder, { recursive: true, force: true }));

const envPath = (): string => join(folder, '.env');
const envText = (): string => readFileSync(envPath(), 'utf8');

/** The application as Discord describes it, set up the way the bot needs it. */
function application(overrides: object = {}): object {
  return {
    id: APPLICATION,
    name: 'Lucy',
    bot_public: false,
    interactions_endpoint_url: null,
    flags: 1 << 19,
    owner: { id: OWNER, username: 'owner', global_name: 'The Owner' },
    team: null,
    ...overrides,
  };
}

const PRIVATE_PROVIDER = { provider_name: 'one', has_no_training: true, has_zdr: false };

/** Discord and the gateway, as far as the setup asks them. */
interface FakeWeb {
  /** Answers in their place. */
  request: WebRequest;
  /** What was asked, with the headers that were sent. */
  seen: { url: string; headers: Record<string, string> }[];
  /** What Discord says about the application; changed by a test to stand for clicks in the portal. */
  application: object;
  /** The credits of the gateway account. */
  credits: object;
  /** The providers by model. A model that is not listed does not exist. */
  models: Record<string, object[]>;
  /** Whether there is no network. */
  offline: boolean;
}

function fakeWeb(overrides: Partial<Omit<FakeWeb, 'request' | 'seen'>> = {}): FakeWeb {
  const web: FakeWeb = {
    seen: [],
    application: application(),
    credits: { balance: '4.20', total_used: '0.80', token_pass: null },
    models: {
      'tencent/hy4.1-flash': [PRIVATE_PROVIDER],
      'anthropic/claude-haiku-5.5': [PRIVATE_PROVIDER],
      'openai/gpt-transcribe': [PRIVATE_PROVIDER],
    },
    offline: false,
    ...overrides,
    request: async (url: string, { headers }: { headers: Record<string, string> }): Promise<Response> => {
      web.seen.push({ url, headers });
      if (web.offline) {
        // The message repeats a header, as those of the real `fetch` may do.
        const cause = Object.assign(new Error(JSON.stringify(headers)), { code: 'ENOTFOUND' });
        throw new TypeError(`fetch failed ${JSON.stringify(headers)}`, { cause });
      }
      const refused = Response.json({ message: `401: Unauthorized ${JSON.stringify(headers)}` }, { status: 401 });
      if (url === 'https://discord.com/api/v10/applications/@me') {
        const known = [TOKEN, NEW_TOKEN].map((token: string): string => `Bot ${token}`);
        return known.includes(headers.authorization ?? '') ? Response.json(web.application) : refused;
      }
      if (url === 'https://ai-gateway.vercel.sh/v1/credits') {
        return headers.authorization === `Bearer ${GATEWAY_KEY}` ? Response.json(web.credits) : refused;
      }
      const model = /^https:\/\/ai-gateway\.vercel\.sh\/v1\/models\/(.+)\/endpoints$/.exec(url)?.[1];
      const endpoints = web.models[model ?? ''];
      return endpoints
        ? Response.json({ data: { id: model, endpoints } })
        : Response.json({ error: { message: 'Not found' } }, { status: 404 });
    },
  };
  return web;
}

/** What the wizard asks, and what is typed then. A function gives the typed text after doing something first. */
type Step = readonly [question: string, answer: string | (() => string)];

/** How a run ended. */
interface Run {
  /** The exit code. */
  code: number;
  /** What was written to the terminal. */
  output: string;
}

interface RunOptions {
  web?: FakeWeb;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  terminal?: boolean;
}

/** Runs the setup with a person at the terminal who waits for each question and then types. */
async function run(steps: readonly Step[], options: RunOptions = {}): Promise<Run> {
  const { web = fakeWeb(), args = [], env = {}, terminal = true } = options;
  const input = Object.assign(new PassThrough(), { isTTY: terminal });
  const waiting = [...steps];
  const start = written.length;
  let read = 0;
  const output = new Writable({
    write: (chunk: Buffer, _encoding: BufferEncoding, done: () => void): void => {
      written.push(chunk.toString());
      done();
      const all = written.slice(start).join('');
      const [question, answer] = waiting[0] ?? [];
      if (question === undefined || answer === undefined) return;
      const at = all.indexOf(question, read);
      if (at < 0) return;
      waiting.shift();
      read = at + question.length;
      setImmediate((): void => {
        const typed = typeof answer === 'string' ? answer : answer();
        input.write(typed.includes(CTRL_C) ? typed : `${typed}\r`);
      });
    },
  });
  const code = await runSetup({ args, folder, env, input, output, request: web.request });
  expect(waiting, 'questions that never came').toEqual([]);
  return { code, output: written.slice(start).join('') };
}

const CHECK = { args: ['--check'] };

/** The answers of a first run in which everything goes well. */
const FIRST_RUN: readonly Step[] = [
  ['Paste the bot token', TOKEN],
  ['Is that you: The Owner (owner)?', ENTER],
  ['Paste the gateway key', GATEWAY_KEY],
  ['or type another', 'Europe/Berlin'],
];

/** An `.env` with everything the wizard asks about, comments and settings of its own. */
const EXISTING = [
  '# My bot. Do not touch!',
  `DISCORD_API_KEY="${TOKEN}"   # the token`,
  '',
  `  export AI_GATEWAY_API_KEY = ${GATEWAY_KEY}`,
  `DISCORD_OWNER_ID='${OWNER}'`,
  'TIME_ZONE=Europe/Berlin # home',
  '#TIME_ZONE=Asia/Tokyo',
  'BOT_STATUS="two',
  'TIME_ZONE=lines"',
  'MODEL_ID=',
  'UNKNOWN=kept',
].join('\n');

function writeExisting(text: string = EXISTING): void {
  writeFileSync(envPath(), text, { mode: 0o600 });
}

describe('setup wizard', () => {
  test('leads from nothing to settings the bot accepts, in a file for its owner alone', async () => {
    const web = fakeWeb();
    const { code, output } = await run(FIRST_RUN, { web });

    expect(code).toBe(0);
    expect(readEnv(parseEnv(envText()))).toMatchObject({
      discordToken: TOKEN,
      replies: { mode: 'gateway', apiKey: GATEWAY_KEY },
      ownerId: OWNER,
      timeZone: 'Europe/Berlin',
    });
    expect(statSync(envPath()).mode & 0o777).toBe(0o600);
    expect(readdirSync(folder).sort()).toEqual(['.env', '.env.example']);
    expect(output).toContain('belongs to the application "Lucy"');
    expect(output).toContain(`client_id=${APPLICATION}`);
    expect(output).toMatch(/npm start[\s\S]*\/init/);
    // A visible answer shows as it is typed, so the terminal of these tests would show a key as well.
    expect(output).toContain('Europe/Berlin');
  });

  test('a new file is the example with only the answered lines filled in', async () => {
    await run(FIRST_RUN);
    const example = readFileSync(EXAMPLE, 'utf8').split('\n');
    const changed = envText()
      .split('\n')
      .filter((line: string, index: number): boolean => line !== example[index]);
    expect(changed).toEqual([
      `DISCORD_API_KEY=${TOKEN}`,
      `AI_GATEWAY_API_KEY=${GATEWAY_KEY}`,
      `DISCORD_OWNER_ID=${OWNER}`,
      'TIME_ZONE=Europe/Berlin',
    ]);
  });

  test('sends each key only to the service it belongs to', async () => {
    const web = fakeWeb();
    await run(FIRST_RUN, { web });
    const places = SECRETS.map((secret: string): string[] =>
      web.seen
        .filter((asked): boolean => JSON.stringify(asked).includes(secret))
        .map(({ url }): string => new URL(url).host),
    );
    expect(places).toEqual([['discord.com'], [], ['ai-gateway.vercel.sh']]);
  });

  test('changes one line of an existing file and leaves every other byte', async () => {
    writeExisting();
    const { code } = await run([
      ['A bot token is set already. Keep it?', 'n'],
      ['Paste the bot token', NEW_TOKEN],
      ['The owner is The Owner (owner). Keep that?', 'y'],
      ['A gateway key is set already. Keep it?', 'yes'],
      ['Press Enter for Europe/Berlin, which is set now', ENTER],
    ]);
    expect(code).toBe(0);
    expect(envText()).toBe(EXISTING.replace(`"${TOKEN}"`, NEW_TOKEN));
  });

  test('leaves a file alone when every answer is to keep what is set', async () => {
    writeExisting();
    const before = statSync(envPath());
    const { output } = await run([
      ['Keep it?', ENTER],
      ['Keep that?', ENTER],
      ['Keep it?', ENTER],
      ['Press Enter for Europe/Berlin', ENTER],
    ]);
    expect(output).toContain('left it as it is');
    expect(envText()).toBe(EXISTING);
    expect(statSync(envPath()).ino).toBe(before.ino);
  });

  test('closes a file that others could read, even when no setting changes', async () => {
    writeExisting();
    chmodSync(envPath(), 0o644);
    await run([
      ['Keep it?', ENTER],
      ['Keep that?', ENTER],
      ['Keep it?', ENTER],
      ['Press Enter for Europe/Berlin', ENTER],
    ]);
    expect(envText()).toBe(EXISTING);
    expect(statSync(envPath()).mode & 0o777).toBe(0o600);
  });

  test('writes through a link to the file it stands for', async () => {
    mkdirSync(join(folder, 'elsewhere'));
    writeFileSync(join(folder, 'elsewhere', 'settings'), 'UNKNOWN=kept\n');
    symlinkSync(join(folder, 'elsewhere', 'settings'), envPath());
    await run(FIRST_RUN);
    expect(readFileSync(join(folder, 'elsewhere', 'settings'), 'utf8')).toContain(`UNKNOWN=kept\nDISCORD_API_KEY=${TOKEN}`);
    expect(readdirSync(join(folder, 'elsewhere'))).toEqual(['settings']);
  });

  test.each([[[]], [['--check']]])('leaves a link alone whose file is missing, and says so (%j)', async (args: string[]) => {
    const missing = join(folder, 'not-connected', 'settings');
    symlinkSync(missing, envPath());

    await expect(run([], { args })).rejects.toThrow('.env is a link to a file that is not there');
    expect(readlinkSync(envPath())).toBe(missing);
  });

  test('leaves a file alone that is not UTF-8 text', async () => {
    const bytes = Buffer.from([...Buffer.from('UNKNOWN=caf'), 0xe9]);
    writeFileSync(envPath(), bytes);

    await expect(run([])).rejects.toThrow('not saved as UTF-8');
    expect(readFileSync(envPath())).toEqual(bytes);
  });

  test('says where to click for each open point and looks again after the change', async () => {
    const web = fakeWeb({
      application: application({ bot_public: true, interactions_endpoint_url: 'https://example.com/x', flags: 0 }),
    });
    const { code, output } = await run(
      [
        ['Paste the bot token', TOKEN],
        [
          'I look again',
          (): string => {
            web.application = application({ flags: 0 });
            return ENTER;
          },
        ],
        [
          'I look again',
          (): string => {
            web.application = application();
            return ENTER;
          },
        ],
        ...FIRST_RUN.slice(1),
      ],
      { web },
    );
    expect(code).toBe(0);
    const [, first = '', second = ''] = output.split(/this has to change:|This is still open:/);
    expect(first).toMatch(/"Install Link" to "None"[\s\S]*"Public Bot"/);
    expect(first).toContain('empty "Interactions Endpoint URL"');
    expect(first).toContain('turn on "Message Content Intent"');
    expect(second).not.toContain('Public Bot');
    expect(second).toContain('turn on "Message Content Intent"');
    expect(output).toContain('is set up the way the bot needs it');
    expect(output).not.toContain('does not start before');
  });

  test('goes on with a public application when told to, and says at the end that the bot will not start', async () => {
    const { code, output } = await run(
      [['Paste the bot token', TOKEN], ['I look again', 'n'], ...FIRST_RUN.slice(1)],
      { web: fakeWeb({ application: application({ bot_public: true }) }) },
    );
    expect(code).toBe(0);
    expect(output.split('does not start before this is changed')[1]).toContain('turn off "Public Bot"');
  });

  test('asks for the token again when it was reset while the application was changed', async () => {
    const web = fakeWeb({ application: application({ bot_public: true }) });
    const { request } = web;
    let reset = false;
    web.request = async (url, init): ReturnType<WebRequest> =>
      reset && init.headers.authorization === `Bot ${TOKEN}` ? Response.json({}, { status: 401 }) : request(url, init);
    await run(
      [
        ['Paste the bot token', TOKEN],
        [
          'I look again',
          (): string => {
            reset = true;
            web.application = application();
            return ENTER;
          },
        ],
        ['no longer accepts this token', NEW_TOKEN],
        ...FIRST_RUN.slice(1),
      ],
      { web },
    );
    expect(parseEnv(envText()).DISCORD_API_KEY).toBe(NEW_TOKEN);
  });

  test('asks again after a wrong token, a wrong key and an empty answer', async () => {
    const { code, output } = await run([
      ['Paste the bot token', 'not the token'],
      ['Discord does not accept this token', ENTER],
      ['Nothing arrived', TOKEN],
      ['Is that you', ENTER],
      ['Paste the gateway key', 'fake-wrong-key'],
      ['The gateway does not accept this key', GATEWAY_KEY],
      ['or type another', ENTER],
    ]);
    expect(code).toBe(0);
    expect(output).not.toMatch(/not the token|fake-wrong-key/);
    expect(parseEnv(envText())).toMatchObject({ DISCORD_API_KEY: TOKEN, AI_GATEWAY_API_KEY: GATEWAY_KEY });
  });

  test('does not take the second line of a paste for the next answer, nor show it', async () => {
    const { output } = await run([
      ['Paste the bot token', `${TOKEN}\r${GATEWAY_KEY}\r${GATEWAY_KEY}`],
      ...FIRST_RUN.slice(1),
    ]);
    expect(output).not.toContain(GATEWAY_KEY);
    expect(parseEnv(envText()).DISCORD_OWNER_ID).toBe(OWNER);
  });

  test('lets a member of the team that owns the application pick themselves', async () => {
    const member = (id: string, username: string, membership_state: number): object => ({
      membership_state,
      role: 'admin',
      user: { id, username, global_name: null },
    });
    const team = {
      owner_user_id: OWNER,
      members: [member(ALICE, 'alice', 2), member('800000000000000009', 'invited', 1), member(OWNER, 'owner', 2)],
    };
    // For a team, Discord names an account that stands for the team as the owner.
    const web = fakeWeb({ application: application({ owner: { id: '800000000000000008', username: 'team8' }, team }) });
    const { output } = await run(
      [
        ['Paste the bot token', TOKEN],
        ['Your number (1 to 2)', '3'],
        ['That is no user id', '2'],
        ...FIRST_RUN.slice(2),
      ],
      { web },
    );
    expect(output).toMatch(/1\. owner\n\s+2\. alice\n/);
    expect(output).not.toMatch(/invited|team8/);
    expect(parseEnv(envText()).DISCORD_OWNER_ID).toBe(ALICE);
  });

  test('takes another owner only when it looks like a user id', async () => {
    await run([
      ['Paste the bot token', TOKEN],
      ['Is that you', 'n'],
      ['Your user id', '@alice'],
      ['That is no user id', '12345'],
      ['That is no user id', ALICE],
      ...FIRST_RUN.slice(2),
    ]);
    expect(parseEnv(envText()).DISCORD_OWNER_ID).toBe(ALICE);
  });

  test('says what it could not check without a network, and goes on', async () => {
    const { code, output } = await run(
      [
        ['Paste the bot token', TOKEN],
        ['Your user id', OWNER],
        ['Paste the gateway key', GATEWAY_KEY],
        ['or type another', 'Europe/Berlin'],
      ],
      { web: fakeWeb({ offline: true }) },
    );
    expect(code).toBe(0);
    expect(output).toContain('I could not reach Discord (ENOTFOUND)');
    expect(output).toContain('I could not reach the gateway (ENOTFOUND)');
    expect(output).toContain('`npm start` prints the link');
    expect(readEnv(parseEnv(envText())).ownerId).toBe(OWNER);
  });

  test.each([
    ['0.00', '5.00', 'so no model may answer'],
    ['0', '0', 'starts with the first request'],
  ])('says that the balance is 0 (%s left, %s used)', async (balance, used, expected) => {
    const { code, output } = await run(FIRST_RUN, { web: fakeWeb({ credits: { balance, total_used: used } }) });
    expect(code).toBe(0);
    expect(output).toContain('balance is 0');
    expect(output).toContain(expected);
  });

  test.each([
    ['a hidden question', 'Paste the bot token', CTRL_C],
    ['half a key', 'Paste the bot token', `fake${CTRL_C}`],
    ['a visible question', 'The owner is', CTRL_C],
    ['the last question', 'or type another', CTRL_C],
  ])('Ctrl+C at %s leaves the file byte for byte as it was', async (_where, question, typed) => {
    writeExisting();
    const steps: Step[] = [
      ['A bot token is set already', 'n'],
      ['Paste the bot token', NEW_TOKEN],
      ['The owner is', ENTER],
      ['A gateway key is set already', ENTER],
      ['or type another', 'Asia/Tokyo'],
    ];
    const at = steps.findIndex(([asked]: Step): boolean => asked === question);
    const { code, output } = await run([...steps.slice(0, at), [question, typed]]);
    expect(code).toBe(130);
    expect(output).toContain('Stopped. Nothing was changed.');
    expect(envText()).toBe(EXISTING);
    expect(readdirSync(folder).sort()).toEqual(['.env', '.env.example']);
  });

  test('ends the same way on Ctrl+D, and goes on after Ctrl+Z, which would give the terminal its echo back', async () => {
    const ended = await run([['Paste the bot token', '\x04']]);
    expect(ended.code).toBe(130);
    expect(ended.output).toContain('Stopped. Nothing was changed.');

    const { code } = await run([['Paste the bot token', `\x1a${TOKEN}`], ...FIRST_RUN.slice(1)]);
    expect(code).toBe(0);
    expect(parseEnv(envText()).DISCORD_API_KEY).toBe(TOKEN);
  });

  test('ends the same way when the terminal goes away', async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const output = new Writable({
      write: (chunk: Buffer, _encoding: BufferEncoding, done: () => void): void => {
        written.push(chunk.toString());
        if (chunk.toString().includes('Paste the bot token')) setImmediate((): PassThrough => input.end());
        done();
      },
    });

    expect(await runSetup({ args: [], folder, env: {}, input, output, request: fakeWeb().request })).toBe(130);
    expect(readdirSync(folder)).toEqual(['.env.example']);
  });

  test('Ctrl+C while Discord is being asked ends the request and changes nothing', async () => {
    const web = fakeWeb();
    let ended = false;
    web.request = (_url, { signal }): ReturnType<WebRequest> =>
      new Promise((_resolve: (answer: Response) => void, reject: (error: Error) => void): void => {
        signal.addEventListener('abort', (): void => {
          ended = true;
          reject(new Error('aborted'));
        });
        input.write(CTRL_C);
      });
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const output = new Writable({
      write: (chunk: Buffer, _encoding: BufferEncoding, done: () => void): void => {
        written.push(chunk.toString());
        if (chunk.toString().includes('Paste the bot token')) setImmediate((): boolean => input.write(`${TOKEN}\r`));
        done();
      },
    });
    expect(await runSetup({ args: [], folder, env: {}, input, output, request: web.request })).toBe(130);
    expect(ended).toBe(true);
    expect(readdirSync(folder)).toEqual(['.env.example']);
  });

  test('keeps the echo of the terminal off from the first question to the end, and what comes in between is not shown', async () => {
    const switched: boolean[] = [];
    const input = Object.assign(new PassThrough(), {
      isTTY: true,
      setRawMode: (on: boolean): number => switched.push(on),
    });
    const web = fakeWeb();
    let during: boolean[] = [];
    let output = '';
    const screen = new Writable({
      write: (chunk: Buffer, _encoding: BufferEncoding, done: () => void): void => {
        written.push(chunk.toString());
        output += chunk.toString();
        if (chunk.toString().includes('Paste the bot token')) setImmediate((): boolean => input.write(`${TOKEN}\r`));
        if (chunk.toString().includes('Is that you')) setImmediate((): boolean => input.write(CTRL_C));
        done();
      },
    });
    const request: WebRequest = async (url, init): ReturnType<WebRequest> => {
      // The key is pasted a second time while Discord is being asked.
      input.write(`${TOKEN}\r`);
      await new Promise((resolve: (value: unknown) => void): void => void setImmediate(resolve));
      during = [...switched];
      return web.request(url, init);
    };
    expect(await runSetup({ args: [], folder, env: {}, input, output: screen, request })).toBe(130);
    expect(during).toEqual([true]);
    expect(switched).toEqual([true, false]);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain('That is no user id');
  });

  test('takes only time zones the bot takes', async () => {
    writeExisting(EXISTING.replace('TIME_ZONE=Europe/Berlin #', 'TIME_ZONE=Berlin #'));
    const { output } = await run([
      ['Keep it?', ENTER],
      ['Keep that?', ENTER],
      ['Keep it?', ENTER],
      ['has to be replaced', '+02:00'],
      ['I do not know that time zone', 'America/New_York'],
    ]);
    expect(output).toContain('has to be replaced');
    expect(envText()).toBe(EXISTING.replace('Europe/Berlin #', 'America/New_York #'));
  });

  test('does not overwrite a file that somebody else changed in the meantime', async () => {
    writeExisting();
    const steps: Step[] = [
      ['Keep it?', ENTER],
      ['Keep that?', ENTER],
      ['Keep it?', ENTER],
      [
        'or type another',
        (): string => {
          writeFileSync(envPath(), 'NEWER=1\n');
          return 'Asia/Tokyo';
        },
      ],
    ];
    await expect(run(steps)).rejects.toThrow('changed by something else');
    expect(envText()).toBe('NEWER=1\n');
  });

  test('says which settings the environment overrules, and what else in .env is wrong', async () => {
    writeExisting(`${EXISTING}\nDATA_POLICY=strict\n`);
    const { output } = await run(
      [
        ['Keep it?', ENTER],
        ['Keep that?', ENTER],
        ['Keep it?', ENTER],
        ['or type another', ENTER],
      ],
      { env: { DISCORD_OWNER_ID: ALICE, TIME_ZONE: 'Europe/Berlin' } },
    );
    expect(output).toContain('Note: DISCORD_OWNER_ID is also set in your environment');
    expect(output).toContain('- DATA_POLICY must be one of');
  });

  test('without a terminal says so and points to the example', async () => {
    const { code, output } = await run([], { terminal: false });
    expect(code).toBe(1);
    expect(output).toContain('no terminal');
    expect(output).toContain('.env.example');
    expect(readdirSync(folder)).toEqual(['.env.example']);
  });

  test('explains itself when it is called in another way', async () => {
    const { code, output } = await run([], { args: ['--chekc'] });
    expect(code).toBe(1);
    expect(output).toContain('npm run setup -- --check');
  });
});

describe('setup wizard with Malachite on the machine', () => {
  /** Puts a program `mlc` on a PATH that has nothing else. */
  function withMlc(mode: number = 0o755): NodeJS.ProcessEnv {
    const bin = join(folder, 'bin');
    mkdirSync(bin);
    // It must only be looked for: run, it would leave a trace.
    writeFileSync(join(bin, 'mlc'), `#!/bin/sh\ntouch "${folder}/was-run"\n`, { mode });
    return { PATH: `${join(folder, 'nowhere')}:${bin}` };
  }

  test('asks for the agent and who answers, and explains the risk', async () => {
    const { output } = await run(
      [
        ...FIRST_RUN,
        ["The agent's id", 'my agent'],
        ['That is no id of an agent', 'ag_1'],
        ['gateway or agent?', 'both'],
        ['Please type', 'agent'],
      ],
      { env: withMlc() },
    );
    expect(output).toContain('whoever gets into your Discord account can then approve commands');
    expect(readEnv(parseEnv(envText())).replies).toMatchObject({ mode: 'agent', agentId: 'ag_1' });
    expect(readdirSync(folder)).not.toContain('was-run');
  });

  test('sets nothing when no agent is named', async () => {
    const { output } = await run([...FIRST_RUN, ["The agent's id", ENTER]], { env: withMlc() });
    expect(output).not.toContain('gateway or agent?');
    expect(parseEnv(envText())).toMatchObject({ MALACHITE_AGENT_ID: '', REPLY_MODE: '' });
  });

  test('does not ask when there is no program of that name that can be run', async () => {
    const { output } = await run(FIRST_RUN, { env: withMlc(0o644) });
    expect(output).toContain('I did not find its program `mlc`');
  });

  test('leaves the settings of a server at a URL alone', async () => {
    writeExisting('MALACHITE_MCP_URL=http://localhost:1/mcp\n');
    const { output } = await run(FIRST_RUN, { env: withMlc() });
    expect(output).toContain('A Malachite server at a URL is set');
    expect(envText()).toContain('MALACHITE_MCP_URL=http://localhost:1/mcp\n');
  });
});

describe('setup --check', () => {
  const lines = (output: string, mark: 'ok ' | 'fix'): string[] =>
    output.split('\n').filter((line: string): boolean => line.startsWith(`${mark}  `));

  test('finds nothing wrong with a good setup, asks nothing and changes nothing', async () => {
    writeExisting();
    const web = fakeWeb();
    const { code, output } = await run([], { ...CHECK, web, terminal: false });
    expect(lines(output, 'fix')).toEqual([]);
    expect(code).toBe(0);
    expect(output).toContain('application "Lucy"');
    expect(output).toContain('Owner: The Owner (owner).');
    expect(output).toContain('Time zone: Europe/Berlin.');
    expect(output).toContain('Model tencent/hy4.1-flash (MODEL_ID): it exists');
    expect(envText()).toBe(EXISTING);
    const lookedUp = web.seen.filter(({ url }): boolean => url.includes('/models/'));
    expect(lookedUp).toHaveLength(3);
    for (const { headers } of lookedUp) expect(headers).toEqual({});
  });

  test('names everything that is wrong with a bad setup, one line each', async () => {
    writeFileSync(envPath(), `DISCORD_API_KEY=${TOKEN}\nAI_GATEWAY_API_KEY=${GATEWAY_KEY}\n`);
    chmodSync(envPath(), 0o644);
    const web = fakeWeb({
      application: application({ bot_public: true, interactions_endpoint_url: 'https://example.com/x', flags: 0 }),
      credits: { balance: '0', total_used: '5' },
    });
    const { code, output } = await run([], { ...CHECK, web });
    expect(code).toBe(1);
    const wrong = lines(output, 'fix');
    expect(wrong).toHaveLength(6);
    for (const expected of ['chmod 600 .env', 'Public Bot', 'Endpoint', 'Message Content', 'OWNER_ID', 'balance is 0']) {
      expect(wrong.filter((line: string): boolean => line.includes(expected)), expected).toHaveLength(1);
    }
    expect(output).toContain('6 of ');
  });

  test('says that a token and a key are rejected, and which settings the bot cannot read', async () => {
    writeExisting('DISCORD_API_KEY=wrong\nAI_GATEWAY_API_KEY=wrong\nDISCORD_OWNER_ID=me\nPROFILES=maybe\n');
    const { code, output } = await run([], CHECK);
    expect(code).toBe(1);
    const wrong = lines(output, 'fix').join('\n');
    expect(wrong).toContain('Discord token: Discord rejects it');
    expect(wrong).toContain('Gateway key: the gateway rejects it');
    expect(wrong).toContain('DISCORD_OWNER_ID is not a Discord user id');
    expect(wrong).toContain('PROFILES must be on or off');
  });

  test('says when a model does not exist and when no provider of it keeps to the data policy', async () => {
    writeExisting(`${EXISTING}\nMODEL_ID=tencent/hy4.1-flahs\nDEEP_MODEL_ID=some/open\nMODEL_FALLBACKS=off\n`);
    const web = fakeWeb();
    web.models['some/open'] = [{ provider_name: 'two', has_no_training: false, has_zdr: false }];
    const { code, output } = await run([], { ...CHECK, web });
    expect(code).toBe(1);
    expect(lines(output, 'fix')).toEqual([
      expect.stringContaining('Model tencent/hy4.1-flahs (MODEL_ID): the gateway has no such model'),
      expect.stringContaining('Model some/open (DEEP_MODEL_ID): none of its providers keeps to DATA_POLICY=no-training'),
    ]);
  });

  test.each([
    ['any', { has_no_training: false, has_zdr: false }, 0],
    ['no-training', { has_no_training: true, has_zdr: false }, 0],
    ['no-retention', { has_no_training: true, has_zdr: false }, 1],
    ['no-retention', { has_no_training: true, has_zdr: true }, 0],
    ['no-training', {}, 1],
  ])('with DATA_POLICY=%s a provider with %o makes the exit code %i', async (policy, promises, expected) => {
    writeExisting(`${EXISTING}\nDATA_POLICY=${policy}\nMODEL_FALLBACKS=off\nTRANSCRIBE_MODEL_ID=off\n`);
    const web = fakeWeb({ models: { 'tencent/hy4.1-flash': [{ provider_name: 'one', ...promises }] } });
    expect((await run([], { ...CHECK, web })).code).toBe(expected);
  });

  test('neither shows nor sends a key that stands in the line of a model', async () => {
    writeExisting(`${EXISTING}\nMODEL_ID=${GATEWAY_KEY}\n`);
    const web = fakeWeb();
    const { code, output } = await run([], { ...CHECK, web });
    expect(code).toBe(1);
    expect(output).toContain('MODEL_ID is no model id');
    expect(web.seen.filter(({ url }): boolean => url.includes(GATEWAY_KEY))).toEqual([]);
  });

  test('counts what it could not check without a network as open', async () => {
    writeExisting();
    const { code, output } = await run([], { ...CHECK, web: fakeWeb({ offline: true }) });
    expect(code).toBe(1);
    expect(lines(output, 'fix')).toHaveLength(5);
    expect(output).toContain('I could not reach Discord');
  });

  test('says that there is no .env, unless the environment has the settings', async () => {
    const missing = await run([], CHECK);
    expect(missing.code).toBe(1);
    expect(missing.output).toContain('there is none yet');
    const present = await run([], { ...CHECK, env: parseEnv(EXISTING) });
    expect(present.code).toBe(0);
  });

  test('looks for the program of Malachite only when an agent is set', async () => {
    writeExisting(`${EXISTING}\nMALACHITE_AGENT_ID=ag_1\nREPLY_MODE=agent\n`);
    const { code, output } = await run([], CHECK);
    expect(code).toBe(1);
    expect(lines(output, 'fix')).toEqual([expect.stringContaining('did not find `mlc` on the PATH')]);
  });
});

describe('withSettings', () => {
  const set = (text: string, value: string): string => withSettings(text, new Map([['A', value]]));

  test.each([
    ['A=1\r\nB=2\r\n', 'A=x\r\nB=2\r\n'],
    ['A= # why\nB=2', 'A=x # why\nB=2'],
    ['A=1\nA=2\n', 'A=1\nA=x\n'],
    ['#A=1\nB=2', '#A=1\nB=2\nA=x\n'],
    ['B="\nA=1\n"\nA=2', 'B="\nA=1\n"\nA=x'],
    ['A="one\ntwo" # why\nB=2', 'A=x # why\nB=2'],
    ["A='open\nB=2", 'A=x\nB=2'],
    ['', 'A=x\n'],
  ])('sets the value in %j', (text, expected) => {
    expect(set(text, 'x')).toBe(expected);
  });

  test('puts quotes around a value that would be cut without them', () => {
    expect(set('A=', 'x#y')).toBe("A='x#y'");
    expect(set('A=', "x'y")).toBe("A=`x'y`");
    expect(() => set('A=', "x'`y")).toThrow('both kinds of quotes');
  });

  test('changes nothing when Node would read another setting wrongly afterwards', () => {
    // Node takes the next line for the value of a setting that is followed by spaces only.
    expect(() => set('B=  \nA=1\n', 'x')).toThrow('I left .env alone');
  });

  test('names only what it was given when that happens: a key can stand where a name should', () => {
    // The quote that is not closed ends at the one in the new value, and the key is then read as a name.
    const broken = `MALACHITE_MCP_TOKEN='\n${GATEWAY_KEY}==\n`;
    const refused = (): string => withSettings(broken, new Map([['DISCORD_API_KEY', "to'k"]]));

    expect(refused).toThrow('because DISCORD_API_KEY and another setting would be read wrongly');
    expect(refused).not.toThrow(GATEWAY_KEY);
  });
});

describe('what Discord and the gateway answer', () => {
  const answers = (body: object | string, status: number = 200): WebRequest => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return async (): Promise<Response> => new Response(text, { status });
  };

  test('is waited for no longer than 15 seconds', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    onTestFinished((): void => timeout.mockRestore());
    const silent: WebRequest = (_url, { signal }) =>
      new Promise((_resolve: (answer: Response) => void, reject: (error: unknown) => void): void => {
        signal.addEventListener('abort', (): void => reject(signal.reason));
        limit.abort(new DOMException('The operation timed out.', 'TimeoutError'));
      });

    await expect(askWeb(silent, 'https://example.com', {})).resolves.toEqual({ why: 'no answer within 15 seconds' });
    expect(timeout).toHaveBeenCalledWith(15_000);
  });

  test('may be a page of something in between: then only its status counts', async () => {
    await expect(askWeb(answers('<html>Sign in</html>', 502), 'https://example.com', {})).resolves.toEqual({
      status: 502,
      body: undefined,
    });
  });

  test('is shown without characters that would move the cursor or turn the writing around', async () => {
    const owner = { id: OWNER, username: 'al\u202eice', global_name: null };
    const found = await checkApplication(TOKEN, answers(application({ name: 'Lu\u001b[2Jcy\n', owner })));

    expect(found).toMatchObject({ application: { name: 'Lu[2Jcy', owners: [{ name: 'alice' }] } });
    expect(plain('a\u2028b\u0007c')).toBe('abc');
  });

  test.each([
    ['the flag of bots in few servers', { flags: 1 << 19 }],
    ['the flag of bots in many servers', { flags: 1 << 18 }],
    ['the flags as text, which has room for all of them', { flags: 0, flags_new: String(1n << 19n) }],
  ])('says that the bot may read messages with %s', async (_case, flags) => {
    const found = await checkApplication(TOKEN, answers(application(flags)));

    expect(found).toMatchObject({ kind: 'found', application: { openPoints: [] } });
  });

  test('counts what is left of a pass as credit', async () => {
    const pass = { balance: '0', total_used: '5', token_pass: { remaining: '3' } };

    await expect(checkGatewayKey(GATEWAY_KEY, answers(pass))).resolves.toEqual({ kind: 'found', balance: 'credit' });
  });
});

test('no run of these tests wrote any part of a key to the terminal', () => {
  const output = written.join('');
  expect(output.match(/Paste the bot token/g)?.length).toBeGreaterThan(20);
  for (const secret of SECRETS) {
    for (let at = 0; at + 6 <= secret.length; at++) {
      const part = secret.slice(at, at + 6);
      expect(output.includes(part), `characters ${at} to ${at + 6}`).toBe(false);
    }
  }
});
