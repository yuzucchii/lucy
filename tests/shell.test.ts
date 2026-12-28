import type { ApiUser, DispatchResult } from '@slipher/testing';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { abilityRules } from '../src/context/buildContext';
import { hasProgram } from '../src/hasProgram';
import type { ToolArguments } from '../src/malachite/client';
import { visible } from '../src/malachite/commandLine';
import { readShellArguments, Shell, shellDefinition, shellFor, type ShellOptions } from '../src/malachite/shell';
import type { CompletionOptions, ToolDefinition } from '../src/llm/gateway';
import { ALICE, BOB, OWNER, setup, type TestWorld } from './fakeDiscord';
import { type FakeMalachite, fakeMalachite, readCard } from './fakeMalachite';

// The real one, but it can be told that a program is missing.
vi.mock('../src/hasProgram', { spy: true });

/** The bot's secrets, under the names it reads them from, and one more that no name gives away. */
const SECRETS = {
  DISCORD_API_KEY: 'discord-token-value-1234',
  AI_GATEWAY_API_KEY: 'gateway-key-value-5678',
  VERCEL_AI_GATEWAY_API_KEY: 'vercel-key-value-9012',
  MALACHITE_MCP_TOKEN: 'mcp-token-value-3456',
  DATABASE_PASSWORD: 'password-value-7890',
  SOMETHING_ELSE: 'unlisted-value-2468',
};

/** A folder with a stand-in for `mlc` in `bin`. */
function host(): { home: string; mlcPath: string; profilePath: string } {
  const home = mkdtempSync(join(tmpdir(), 'shell-'));
  const mlcPath = join(mkdtempSync(join(tmpdir(), 'bin-')), 'mlc');
  writeFileSync(mlcPath, '#!/bin/sh\necho "stand-in mlc $*"\n');
  chmodSync(mlcPath, 0o755);
  return { home, mlcPath, profilePath: join(home, 'bash_profile') };
}

const shellOf = (options: Partial<ShellOptions> = {}): { shell: Shell; home: string; profilePath: string } => {
  const { home, mlcPath, profilePath } = host();
  const env = { PATH: '/usr/bin:/bin', HOME: home, ...SECRETS };
  return { shell: new Shell({ env, mlcPath, profilePath, ...options }), home, profilePath };
};

const running = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** The names of the tools that went with a request to the model. */
const offered = (options: CompletionOptions | undefined): string[] =>
  (options?.tools ?? []).map((tool: ToolDefinition): string => tool.name);

/** Presses a button under a message of the bot in the channel that everybody sees. */
const pressIn = (world: TestWorld, user: ApiUser, customId: string): Promise<DispatchResult> =>
  world.bot.clickButton(customId, {
    user,
    guildId: world.guild.id,
    channel: world.general,
    allowSyntheticSource: true,
  });

describe("the bot's shell", () => {
  test('finds `mlc` where it is said to be, and node, npm and git', async () => {
    const { shell } = shellOf();

    await expect(shell.run('mlc agent status')).resolves.toEqual({
      text: 'stand-in mlc agent status',
      isError: false,
    });
    const found = await shell.run('command -v node npm git');
    expect(found.isError).toBe(false);
    expect(found.text.split('\n')).toHaveLength(3);
  });

  test('is given none of the secrets, and no variable it has no use for', async () => {
    const { shell, home } = shellOf();

    const { text } = await shell.run('env');

    expect(text).toContain(`HOME=${home}`);
    for (const [name, value] of Object.entries(SECRETS)) {
      expect(text).not.toContain(name);
      expect(text).not.toContain(value);
    }
    expect(text).not.toContain('[secret]');
  });

  test('blanks out a key that a command reads from a file', async () => {
    const { shell, home } = shellOf();
    writeFileSync(join(home, '.env'), `DISCORD_API_KEY=${SECRETS.DISCORD_API_KEY}\n`);

    const { text } = await shell.run('cat .env');

    expect(text).not.toContain(SECRETS.DISCORD_API_KEY);
    expect(text).toContain('[secret]');
  });

  test("reads the host's profile when there is one, and no file of the user's shell", async () => {
    const { shell, home, profilePath } = shellOf();
    for (const file of ['.zshrc', '.bashrc', '.bash_profile', '.profile']) {
      writeFileSync(join(home, file), 'echo "read the startup file"\n');
    }
    await expect(shell.run('echo "[$GREETING]"')).resolves.toMatchObject({ text: '[]' });

    writeFileSync(profilePath, 'export GREETING=hello\n');

    await expect(shell.run('echo "[$GREETING]"')).resolves.toMatchObject({ text: '[hello]' });
  });

  test('reports a failure anywhere in a pipeline', async () => {
    const { shell } = shellOf();

    const result = await shell.run('no-such-program | head -n 1');

    expect(result.isError).toBe(true);
    expect(result.text).toContain('command not found');
    expect(result.text).toContain('(exit code 127)');
  });

  test('takes a command that starts with a dash as a command', async () => {
    const { shell } = shellOf();

    const result = await shell.run('-x');

    expect(result.isError).toBe(true);
    expect(result.text).toContain('(exit code 127)');
  });

  test('leaves nothing running', async () => {
    const { shell } = shellOf();

    const { text } = await shell.run('sleep 30 & echo $!');

    const pid = Number(text);
    expect(pid).toBeGreaterThan(1);
    await vi.waitFor(() => expect(running(pid)).toBe(false));
  });

  test('stops a command that takes too long, with what it started', async () => {
    const { shell } = shellOf({ timeoutMs: 500 });

    const result = await shell.run('sleep 30 & echo $!; wait');

    expect(result.isError).toBe(true);
    expect(result.text).toContain('Stopped after 0.5 s');
    await vi.waitFor(() => expect(running(Number(result.text.split('\n')[0]))).toBe(false));
  });

  test.each(['ESRCH', 'EPERM'])('gives the result when nothing is left to stop, which the system calls %s', async (code) => {
    const { shell } = shellOf();
    const kill = vi.spyOn(process, 'kill').mockImplementation((): never => {
      throw Object.assign(new Error(`kill ${code}`), { code });
    });
    onTestFinished((): void => kill.mockRestore());

    await expect(shell.run('echo done')).resolves.toEqual({ text: 'done', isError: false });
    expect(kill).toHaveBeenCalled();
  });

  test('takes one command line and nothing else', () => {
    expect(readShellArguments({ command: 'ls' })).toBe('ls');
    const wrong: ToolArguments[] = [{}, { command: '  ' }, { command: 'a\0b' }, { command: 'ls', cwd: '/' }, { command: 1 }];
    for (const args of wrong) expect(readShellArguments(args)).toBeUndefined();
  });

  test('shows what cannot be seen in a command, and keeps its lines', () => {
    expect(visible('echo a\r\u001b[2K\n\techo b')).toBe('echo a\\u000d\\u001b[2K\n\techo b');
  });
});

describe('the shell in Discord', () => {
  let world: TestWorld;
  let malachite: FakeMalachite;

  beforeEach(async () => {
    malachite = fakeMalachite();
    world = await setup({
      malachite: malachite.client,
      shell: shellOf().shell,
      allowed: [
        [ALICE, 'member'],
        [BOB, 'admin'],
      ],
    });
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const press = (user: ApiUser, customId: string): Promise<DispatchResult> => pressIn(world, user, customId);
  const ask = (author: ApiUser, command: string): Promise<string> => {
    world.model.state.turns = [[{ name: 'bash', args: { command } }]];
    return world.post('run it', { author, mention: true });
  };

  test('runs a command of the owner only after Run on the card that shows it', async () => {
    const command = 'mlc agent status\necho done';

    await ask(OWNER, command);

    const card = readCard(world.sent().at(-1));
    expect(card.content).toContain('in the shell');
    expect(card.content).toContain(`\`\`\`sh\n${command}\n\`\`\``);
    expect((await press(BOB, card.confirm)).content).toContain('Only the one who asked');

    const result = await press(OWNER, card.confirm);

    expect(result.edits.at(-1)?.content).toContain(
      '`bash` ran.\n> $ mlc agent status\n> echo done\n> stand-in mlc agent status\n> done',
    );
    // The model is told what came of it.
    expect(world.shown(world.general.id).at(-1)?.content).toContain('stand-in mlc agent status');
    // It is the bot's shell that ran: nothing of the kind went to Malachite.
    expect(malachite.calls()).toEqual([]);
  });

  test('is offered to nobody but the owner, whoever asks for it', async () => {
    await ask(BOB, 'id');
    expect(offered(world.model.requests[0]?.options)).not.toContain('bash');
    expect(world.sent().at(-1)?.content).toContain('There is no tool called `bash`');

    await ask(ALICE, 'id');
    expect(world.malachiteTools()).toEqual([]);

    const call = { tool: 'bash', args: { command: 'id' } };
    for (const user of [ALICE, BOB]) expect(world.services.gate.judge(user.id, call).kind).toBe('refused');
    await expect(world.services.gate.read(OWNER.id, call)).rejects.toThrow('needs a confirmation');
  });

  test('is offered to the owner along with what needs no button', async () => {
    await world.post('tell me what the agents are doing', { author: OWNER, mention: true });

    const [first] = world.model.requests;
    expect(offered(first?.options)).toEqual(expect.arrayContaining(['bash', 'list_channels']));
    // The guide says which of them is for what.
    const guide = world.services.skills.find(({ name }) => name === 'owner-basics')?.text ?? expect.fail('no guide');
    expect(guide).toMatch(/`list_channels`[^]*`bash`/);
    expect(first?.messages[0]?.content).toContain(guide);
  });
});

describe('what the model is told of the shell', () => {
  test.each([
    [{ cli: true, malachite: true }, '`mlc`, `node`, `npm` and `git` are on the PATH', 'use `list_channels` or the `mlc` tool:'],
    [{ cli: true, malachite: false }, '`mlc`, `node`, `npm` and `git` are on the PATH', 'use the `mlc` tool:'],
    [{ cli: false, malachite: true }, '. `node`, `npm` and `git` are on the PATH', 'use `list_channels`:'],
  ])('names the ways to Malachite that there are: %o', (neighbours, programs, lookups) => {
    const { description } = shellDefinition(neighbours);

    expect(description).toContain(programs);
    expect(description).toContain(lookups);
  });

  test('is nothing of Malachite when there is none', () => {
    const { description } = shellDefinition({ cli: false, malachite: false });

    expect(description).toContain('`node`, `npm` and `git` are on the PATH');
    expect(description).not.toMatch(/mlc|agents|channels/);
  });
});

describe('a bot on a computer', () => {
  const options: ShellOptions = { env: { PATH: '/usr/bin:/bin' }, profilePath: 'bash_profile' };

  test('has a shell when there is bash', () => {
    expect(shellFor(options)).toBeInstanceOf(Shell);
  });

  test('has none when there is no bash, so that nobody is offered what cannot run', () => {
    vi.mocked(hasProgram).mockReturnValueOnce(false);

    expect(shellFor(options)).toBeUndefined();
    expect(hasProgram).toHaveBeenLastCalledWith('/bin/bash', options.env);
  });
});

describe('the shell of a bot without Malachite', () => {
  let world: TestWorld;

  beforeEach(async () => {
    world = await setup({
      shell: shellOf({ mlcPath: undefined }).shell,
      allowed: [
        [ALICE, 'member'],
        [BOB, 'admin'],
      ],
    });
  });
  afterEach(() => world.close());

  test('does what the owner asks for, after Run, and the model knows that this is all there is', async () => {
    world.model.state.turns = [[{ name: 'bash', args: { command: 'echo half full' } }]];

    await world.post('how full is the disk?', { author: OWNER, mention: true });

    const [first] = world.model.requests;
    const system = first?.messages[0]?.content;
    expect(world.malachiteTools(first)).toEqual(['bash']);
    const shell = first?.options?.tools?.find(({ name }: ToolDefinition): boolean => name === 'bash');
    expect(shell?.description).toBe(shellDefinition({ cli: false, malachite: false }).description);
    expect(system).toContain(abilityRules('shell'));
    expect(system).toContain('### The shell');
    expect(system).not.toContain('### Which tool for what');
    const card = readCard(world.sent().at(-1));
    expect(card.content).toContain('echo half full');

    const result = await pressIn(world, OWNER, card.confirm);

    expect(result.edits.at(-1)?.content).toContain('`bash` ran.\n> $ echo half full\n> half full');
  });

  test('is not there for a quick answer, and for nobody but the owner', async () => {
    await world.as(OWNER).run('ask', { question: 'how full is the disk?', quick: true });
    await world.post('how full is the disk?', { author: BOB, mention: true });
    await world.post('how full is the disk?', { author: ALICE, mention: true });

    const told = world.model.requests.map(({ messages }) => messages[0]?.content);
    expect(world.model.requests.flatMap(({ options }) => offered(options))).not.toContain('bash');
    expect(told).toEqual([
      expect.stringContaining(abilityRules('not-set-up')),
      expect.stringContaining(abilityRules('not-set-up')),
      expect.stringContaining(abilityRules('chat-only')),
    ]);
  });
});
