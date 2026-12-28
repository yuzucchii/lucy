import { execFileSync, spawnSync } from 'node:child_process';
import { type Dirent, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { DEFAULT_MODEL_ID, DEFAULT_REASONING_EFFORT, GATEWAY_BASE_URL } from '../src/config';
import { channelPermissions, type PermissionInput } from '../src/discord/permissions';
import { type Env, readEnv } from '../src/env';
import { gatewayModel } from '../src/gatewayModel';
import { type Complete, createGatewayClient, GatewayError } from '../src/llm/gateway';

describe('environment', () => {
  test('accepts either name for the gateway key', () => {
    expect(readEnv({ DISCORD_API_KEY: 'dummy', VERCEL_AI_GATEWAY_API_KEY: 'fallback' }).replies).toEqual({
      mode: 'gateway',
      apiKey: 'fallback',
    });
    expect(
      readEnv({ DISCORD_API_KEY: 'dummy', AI_GATEWAY_API_KEY: 'first', VERCEL_AI_GATEWAY_API_KEY: 'x' }).replies,
    ).toEqual({ mode: 'gateway', apiKey: 'first' });
  });

  test('names what is missing without showing any value', () => {
    expect(() => readEnv({})).toThrow(/DISCORD_API_KEY[\s\S]*AI_GATEWAY_API_KEY \(or VERCEL_AI_GATEWAY_API_KEY\)/);
    const incomplete = (): Env => readEnv({ DISCORD_API_KEY: 'super-secret-value' });
    expect(incomplete).toThrow('AI_GATEWAY_API_KEY');
    expect(incomplete).not.toThrow('super-secret-value');
  });

  test('treats blank variables as unset, and trims the others', () => {
    expect(() => readEnv({ DISCORD_API_KEY: '  ', AI_GATEWAY_API_KEY: ' ' })).toThrow(
      /DISCORD_API_KEY[\s\S]*AI_GATEWAY_API_KEY/,
    );
    expect(
      readEnv({
        DISCORD_API_KEY: ' token ',
        AI_GATEWAY_API_KEY: '  ',
        VERCEL_AI_GATEWAY_API_KEY: ' key ',
        DATABASE_PATH: '  ',
        MALACHITE_AGENT_ID: '  ',
      }),
    ).toEqual({
      discordToken: 'token',
      replies: { mode: 'gateway', apiKey: 'key' },
      databasePath: 'data/chatbot.db',
      soulPath: 'SOUL.md',
      bashProfilePath: 'bash_profile',
      profilesOn: true,
      model: {
        id: 'tencent/hy4.1-flash',
        deepId: 'tencent/hy4.1-flash',
        fallbacks: ['anthropic/claude-haiku-5.5'],
        reasoningEffort: 'none',
        toolReasoningEffort: 'high',
      },
      dataPolicy: 'no-training',
      transcribeModelId: 'openai/gpt-transcribe',
      webSearch: true,
      statusText: 'Ask me anything · /help',
      timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(
      readEnv({
        DISCORD_API_KEY: 'token',
        AI_GATEWAY_API_KEY: 'key',
        DATABASE_PATH: ' other.db ',
        MALACHITE_AGENT_ID: ' ag_1 ',
        MALACHITE_MLC_PATH: ' /x/mlc ',
      }),
    ).toMatchObject({ databasePath: 'other.db', mlcPath: '/x/mlc', malachite: { agentId: 'ag_1', command: '/x/mlc' } });
  });
});

describe('AI gateway client', () => {
  const client = (response: Response, seen: { url?: string; init?: RequestInit | undefined } = {}): Complete =>
    createGatewayClient({
      apiKey: 'dummy-key',
      model: DEFAULT_MODEL_ID,
      reasoningEffort: DEFAULT_REASONING_EFFORT,
      baseUrl: GATEWAY_BASE_URL,
      maxTokens: 100,
      fetch: async (url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
        Object.assign(seen, { url: String(url), init });
        // A busy answer is asked for again: each time it is a body not yet read.
        return response.clone();
      },
      wait: async (): Promise<void> => {},
    });

  test('sends a chat completion for the requested model', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const answer = await client(Response.json({ choices: [{ message: { content: ' hi ' } }] }), seen)([
      { role: 'user', content: 'hello' },
    ]);

    expect(answer).toMatchObject({ content: 'hi', toolCalls: [] });
    expect(seen.url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');
    expect(seen.init?.headers).toMatchObject({ authorization: 'Bearer dummy-key' });
    expect(JSON.parse(z.string().parse(seen.init?.body))).toEqual({
      model: 'tencent/hy4.1-flash',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 100,
      reasoning_effort: 'none',
      stream: false,
      providerOptions: { gateway: { sort: 'tps', caching: 'auto' } },
    });
  });

  test('offers tools and reads the calls the model asks for', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const call = { id: 'call_1', type: 'function', function: { name: 'list_channels', arguments: '{}' } };
    const thought = [{ type: 'reasoning.text', text: 'Look first.' }];
    const response = Response.json({
      choices: [{ message: { content: null, tool_calls: [call], reasoning_details: thought } }],
    });
    const tool = { name: 'list_channels', description: 'Lists.', parameters: { type: 'object' } };

    const reply = await client(response, seen)([{ role: 'user', content: 'hello' }], {
      tools: [tool],
      reasoningEffort: 'high',
    });

    expect(JSON.parse(z.string().parse(seen.init?.body))).toMatchObject({
      tools: [{ type: 'function', function: tool }],
      tool_choice: 'auto',
      reasoning_effort: 'high',
    });
    expect(reply.toolCalls).toEqual([{ id: 'call_1', name: 'list_channels', arguments: '{}' }]);
    // What goes back into the conversation is what came, the thinking included.
    expect(reply.message).toEqual({ role: 'assistant', content: '', tool_calls: [call], reasoning_details: thought });
  });

  test('asks the way the host set it, and says so in the log when it has to ask in another way', async () => {
    const bodies: unknown[] = [];
    const notes: string[] = [];
    const refuseStreams = async (_url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      bodies.push(JSON.parse(z.string().parse(init?.body)));
      return bodies.length === 1
        ? Response.json({ error: { message: 'no streams here' } }, { status: 400 })
        : Response.json({ choices: [{ message: { content: 'hi' } }] });
    };
    const env = readEnv({
      DISCORD_API_KEY: 'dummy',
      AI_GATEWAY_API_KEY: 'dummy-key',
      MODEL_ID: 'some/model',
      DEEP_MODEL_ID: 'some/thinker',
      MODEL_FALLBACKS: 'other/model',
      MODEL_REASONING_EFFORT: 'low',
      MODEL_TOOL_REASONING_EFFORT: 'medium',
      DATA_POLICY: 'no-retention',
    });

    const model = gatewayModel(env, (line: string): number => notes.push(line), refuseStreams);
    await model.complete([{ role: 'user', content: 'hello' }], { onText: (): void => {} });

    expect(model.toolReasoningEffort).toBe('medium');
    expect(model.deepModel).toBe('some/thinker');
    const asked = {
      model: 'some/model',
      reasoning_effort: 'low',
      providerOptions: { gateway: { models: ['other/model'], disallowPromptTraining: true, zeroDataRetention: true } },
    };
    expect(bodies).toMatchObject([asked, asked]);
    expect(notes).toEqual([expect.stringContaining('no streams here')]);
  });

  test('reports refusals and empty answers', async () => {
    const unpaid = client(Response.json({ error: { message: 'no credit' } }, { status: 402 }))([]);
    await expect(unpaid).rejects.toMatchObject({ status: 402 });
    await expect(unpaid).rejects.toThrow('no credit');
    await expect(client(new Response('<html>', { status: 502 }))([])).rejects.toThrow(GatewayError);
    await expect(client(Response.json({ choices: [{ finish_reason: 'length' }] }))([])).rejects.toThrow('length');
  });
});

describe('channel permissions', () => {
  const VIEW = 1n << 10n;
  const base: PermissionInput = {
    guildId: 'g',
    ownerId: 'owner',
    memberId: 'm',
    memberRoleIds: ['staff'],
    roles: [
      { id: 'g', permissions: String(VIEW) },
      { id: 'staff', permissions: '0' },
      { id: 'admin', permissions: String(1n << 3n) },
    ],
    overwrites: [],
  };
  const sees = (change: Partial<PermissionInput>): boolean =>(channelPermissions({ ...base, ...change }) & VIEW) !== 0n;
  const hidden = { id: 'g', type: 0, allow: '0', deny: String(VIEW) };

  test('follows Discord: everyone, then roles, then the member', () => {
    expect(sees({})).toBe(true);
    expect(sees({ overwrites: [hidden] })).toBe(false);
    expect(sees({ overwrites: [hidden, { id: 'staff', type: 0, allow: String(VIEW), deny: '0' }] })).toBe(true);
    expect(sees({ overwrites: [{ id: 'm', type: 1, allow: '0', deny: String(VIEW) }] })).toBe(false);
  });

  test('lets the owner and administrators see everything', () => {
    expect(sees({ overwrites: [hidden], memberId: 'owner' })).toBe(true);
    expect(sees({ overwrites: [hidden], memberRoleIds: ['admin'] })).toBe(true);
  });
});

describe('a fresh copy of the project', () => {
  // A rule that matches more than it means to keeps source out of the repository, and nothing else notices:
  // the folder is still there on the machine it was written on.
  test('has every source file: .gitignore leaves none of them out', () => {
    const root = resolve(__dirname, '..');
    const elsewhere = mkdtempSync(join(tmpdir(), 'ignore-'));
    // No ignore rules of the machine's own: only the project's count.
    const env = { PATH: process.env.PATH, HOME: elsewhere, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
    execFileSync('git', ['init', '--quiet', elsewhere], { env });
    const files = ['src', 'tests', 'prisma', 'deploy']
      .flatMap((folder: string): Dirent[] => readdirSync(join(root, folder), { recursive: true, withFileTypes: true }))
      .filter((entry: Dirent): boolean => entry.isFile())
      .map((entry: Dirent): string => relative(root, join(entry.parentPath, entry.name)))
      .filter((file: string): boolean => !file.startsWith('src/generated/'));

    const checked = spawnSync(
      'git',
      ['--git-dir', join(elsewhere, '.git'), '--work-tree', root, 'check-ignore', '--no-index', '--stdin'],
      { cwd: root, env, input: files.join('\n'), encoding: 'utf8' },
    );

    expect(files).toContain('src/profiles/learner.ts');
    expect(checked.stdout).toBe('');
    // `check-ignore` ends with 1 when none of the files is ignored.
    expect(checked.status).toBe(1);
  });
});
