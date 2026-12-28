import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type Env, malachiteSettings, readEnv } from '../src/env';

const BASE = { DISCORD_API_KEY: 'token', AI_GATEWAY_API_KEY: 'key' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('settings of one host', () => {
  test('are all read from the environment', () => {
    expect(
      readEnv({
        ...BASE,
        DISCORD_OWNER_ID: ' 123456789012345678 ',
        MODEL_ID: 'vendor/model',
        MODEL_REASONING_EFFORT: 'low',
        MODEL_TOOL_REASONING_EFFORT: 'medium',
        MODEL_FALLBACKS: ' other/one, other/two ',
        DEEP_MODEL_ID: ' vendor/deep ',
        DATA_POLICY: 'any',
        TRANSCRIBE_MODEL_ID: 'vendor/ears',
        WEB_SEARCH: 'off',
        BOT_STATUS: ' Here to help ',
        TIME_ZONE: ' Asia/Tokyo ',
        DATABASE_PATH: '/var/bot/history.db',
        SOUL_PATH: '/var/bot/SOUL.md',
        BASH_PROFILE_PATH: ' /var/bot/bash_profile ',
        MALACHITE_MLC_PATH: '/opt/mlc',
        MALACHITE_AGENT_ID: 'ag_1',
      }),
    ).toEqual({
      discordToken: 'token',
      replies: { mode: 'gateway', apiKey: 'key' },
      ownerId: '123456789012345678',
      model: {
        id: 'vendor/model',
        deepId: 'vendor/deep',
        fallbacks: ['other/one', 'other/two'],
        reasoningEffort: 'low',
        toolReasoningEffort: 'medium',
      },
      dataPolicy: 'any',
      transcribeModelId: 'vendor/ears',
      webSearch: false,
      statusText: 'Here to help',
      timeZone: 'Asia/Tokyo',
      databasePath: '/var/bot/history.db',
      soulPath: '/var/bot/SOUL.md',
      bashProfilePath: '/var/bot/bash_profile',
      profilesOn: true,
      mlcPath: '/opt/mlc',
      malachite: { agentId: 'ag_1', command: '/opt/mlc' },
    });
  });

  const AGENT = {
    ...BASE,
    REPLY_MODE: 'agent',
    DISCORD_OWNER_ID: '123456789012345678',
    MALACHITE_AGENT_ID: 'ag_1',
  };

  test('ask for the gateway key too when a Malachite agent answers the owner, for everyone else', () => {
    expect(readEnv({ ...AGENT, REPLY_MODE: ' Agent ' }).replies).toEqual({
      mode: 'agent',
      apiKey: 'key',
      agentId: 'ag_1',
      command: 'mlc',
    });
    expect(() => readEnv({ ...AGENT, AI_GATEWAY_API_KEY: '' })).toThrow('AI_GATEWAY_API_KEY');
    expect(readEnv({ ...AGENT, MALACHITE_MLC_PATH: '/opt/mlc' }).replies).toMatchObject({ command: '/opt/mlc' });
  });

  test('refuse replies by an agent without an owner to answer or an agent on this machine', () => {
    expect(() => readEnv({ ...AGENT, DISCORD_OWNER_ID: '' })).toThrow('DISCORD_OWNER_ID');
    expect(() => readEnv({ ...AGENT, MALACHITE_AGENT_ID: '' })).toThrow('MALACHITE_AGENT_ID');
    const remote = { ...AGENT, MALACHITE_AGENT_ID: '', MALACHITE_MCP_URL: 'http://localhost:1/mcp' };
    expect(() => readEnv(remote)).toThrow('MALACHITE_AGENT_ID');
  });

  test('name no owner unless the host does', () => {
    expect(readEnv(BASE).ownerId).toBeUndefined();
    expect(readEnv({ ...BASE, DISCORD_OWNER_ID: '  ' }).ownerId).toBeUndefined();
  });

  test('keep profiles on unless the host switches them off', () => {
    expect(readEnv(BASE).profilesOn).toBe(true);
    expect(readEnv({ ...BASE, PROFILES: ' ' }).profilesOn).toBe(true);
    expect(readEnv({ ...BASE, PROFILES: 'ON' }).profilesOn).toBe(true);
    expect(readEnv({ ...BASE, PROFILES: ' off ' }).profilesOn).toBe(false);
  });

  test('name another model for when the first one fails, or none', () => {
    expect(readEnv(BASE).model.fallbacks).toEqual(['anthropic/claude-haiku-5.5']);
    expect(readEnv({ ...BASE, MODEL_FALLBACKS: ' OFF ' }).model.fallbacks).toEqual([]);
    expect(readEnv({ ...BASE, MODEL_FALLBACKS: 'vendor/one' }).model.fallbacks).toEqual(['vendor/one']);
  });

  test('think about hard questions with the usual model unless the host names another', () => {
    expect(readEnv({ ...BASE, MODEL_ID: 'vendor/model' }).model.deepId).toBe('vendor/model');
    expect(readEnv({ ...BASE, DEEP_MODEL_ID: 'vendor/deep' }).model).toMatchObject({
      id: 'tencent/hy4.1-flash',
      deepId: 'vendor/deep',
    });
  });

  test('keep to providers that do not train unless the host decides otherwise', () => {
    expect(readEnv(BASE).dataPolicy).toBe('no-training');
    expect(readEnv({ ...BASE, DATA_POLICY: ' No-Retention ' }).dataPolicy).toBe('no-retention');
    expect(readEnv({ ...BASE, DATA_POLICY: 'any' }).dataPolicy).toBe('any');
  });

  test('listen to voice messages, except where nothing may be kept and the host names no model for it', () => {
    const strict = { ...BASE, DATA_POLICY: 'no-retention' };
    expect(readEnv(BASE).transcribeModelId).toBe('openai/gpt-transcribe');
    expect(readEnv({ ...BASE, TRANSCRIBE_MODEL_ID: 'Off' }).transcribeModelId).toBeUndefined();
    expect(readEnv(strict).transcribeModelId).toBeUndefined();
    expect(readEnv({ ...strict, TRANSCRIBE_MODEL_ID: 'vendor/ears' }).transcribeModelId).toBe('vendor/ears');
  });

  test('let the gateway search the web unless the host switches it off', () => {
    expect(readEnv(BASE).webSearch).toBe(true);
    expect(readEnv({ ...BASE, WEB_SEARCH: 'On' }).webSearch).toBe(true);
    expect(readEnv({ ...BASE, WEB_SEARCH: 'off' }).webSearch).toBe(false);
  });

  test('take a status of up to 128 characters, however many bytes they are', () => {
    expect(readEnv(BASE).statusText).toBe('Ask me anything · /help');
    expect(readEnv({ ...BASE, BOT_STATUS: '👋'.repeat(128) }).statusText).toBe('👋'.repeat(128));
  });

  test('take the time zone of the machine unless the host names one', () => {
    expect(readEnv(BASE).timeZone).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(readEnv({ ...BASE, TIME_ZONE: 'America/New_York' }).timeZone).toBe('America/New_York');
  });

  test.each(['', ':/etc/localtime', 'GMT+5', 'Foo/Bar'])(
    'take UTC, and do not stop the start, on a machine whose own setting TZ="%s" names no place',
    (own: string) => {
      vi.stubEnv('TZ', own);

      expect(readEnv(BASE).timeZone).toBe('UTC');
      expect(readEnv({ ...BASE, TIME_ZONE: 'Asia/Tokyo' }).timeZone).toBe('Asia/Tokyo');
    },
  );

  test('say what a time zone looks like when there is no such one', () => {
    expect(() => readEnv({ ...BASE, TIME_ZONE: 'Mars/Base' })).toThrow('Europe/Berlin');
  });

  test('say once what is wrong with a list, however many entries are', () => {
    expect(() => readEnv({ ...BASE, MODEL_FALLBACKS: 'one,two' })).toThrow(/^MODEL_FALLBACKS[^\n]*$/);
  });

  test.each([
    ['REPLY_MODE', 'openai'],
    ['PROFILES', 'false'],
    ['MODEL_FALLBACKS', 'gpt'],
    ['MODEL_FALLBACKS', 'vendor/one,,vendor/two'],
    ['MODEL_FALLBACKS', 'vendor/one, off'],
    ['DEEP_MODEL_ID', 'vendor/one,vendor/two'],
    ['DATA_POLICY', 'strict'],
    ['TRANSCRIBE_MODEL_ID', 'whisper'],
    ['WEB_SEARCH', 'yes'],
    ['BOT_STATUS', 'x'.repeat(129)],
    ['TIME_ZONE', 'Mars/Base'],
    ['TIME_ZONE', '+02:00'],
    ['DISCORD_OWNER_ID', 'alice'],
    ['DISCORD_OWNER_ID', '1234'],
    ['MODEL_REASONING_EFFORT', 'lots'],
    ['MODEL_TOOL_REASONING_EFFORT', 'none,high'],
  ])('reject %s=%s, naming the variable and not the value', (name, value) => {
    const read = (): Env => readEnv({ ...BASE, [name]: value });
    expect(read).toThrow(name);
    expect(read).not.toThrow(value);
  });

  test('give a remote server no command line unless the host names one', () => {
    const remote = { ...BASE, MALACHITE_MCP_URL: 'https://malachite.example/mcp', MALACHITE_MCP_TOKEN: 'abc123' };

    expect(readEnv(remote).mlcPath).toBeUndefined();
    expect(readEnv(remote).malachite).toEqual({ url: 'https://malachite.example/mcp', token: 'abc123' });
    expect(readEnv({ ...remote, MALACHITE_MLC_PATH: '/opt/mlc' }).mlcPath).toBe('/opt/mlc');
  });

  test('give a machine without Malachite no command line, unless its host sets something up', () => {
    const folder = mkdtempSync(join(tmpdir(), 'bin-'));
    const elsewhere = { ...BASE, PATH: ['/nowhere', folder].join(delimiter) };

    expect(readEnv(BASE).mlcPath).toBeUndefined();
    expect(readEnv(elsewhere).mlcPath).toBeUndefined();
    // Then it is meant to be there: what is wrong with it is said when it is used.
    expect(readEnv({ ...elsewhere, MALACHITE_AGENT_ID: 'ag_1' }).mlcPath).toBe('mlc');
    expect(readEnv({ ...elsewhere, MALACHITE_MLC_PATH: '/opt/mlc' }).mlcPath).toBe('/opt/mlc');

    writeFileSync(join(folder, 'mlc'), '#!/bin/sh\n');
    chmodSync(join(folder, 'mlc'), 0o755);
    expect(readEnv(elsewhere).mlcPath).toBe('mlc');
    expect(readEnv({ ...elsewhere, MALACHITE_MCP_URL: 'http://localhost:1/mcp' }).mlcPath).toBeUndefined();
  });

  test.each(['http://localhost:8080/mcp', 'http://127.0.0.1:1/mcp', 'http://[::1]:1/mcp'])(
    'take %s without TLS or a token: it does not leave the machine',
    (url) => {
      expect(malachiteSettings({ MALACHITE_MCP_URL: url })).toEqual({ url });
    },
  );

  test.each([
    [{ MALACHITE_MCP_URL: 'not a url' }, 'not an http or https URL'],
    [{ MALACHITE_MCP_URL: 'file:///etc/passwd' }, 'not an http or https URL'],
    [{ MALACHITE_MCP_URL: 'http://malachite.example/mcp', MALACHITE_MCP_TOKEN: 'abc123' }, 'must use https'],
    [{ MALACHITE_MCP_URL: 'http://localhost.example/mcp', MALACHITE_MCP_TOKEN: 'abc123' }, 'must use https'],
    [{ MALACHITE_MCP_URL: 'https://malachite.example/mcp' }, 'MALACHITE_MCP_TOKEN is not set'],
    [{ MALACHITE_MCP_URL: 'https://me:abc123@malachite.example/mcp', MALACHITE_MCP_TOKEN: 't' }, 'must not hold'],
    [{ MALACHITE_MCP_URL: 'https://malachite.example/mcp', MALACHITE_MCP_TOKEN: 'abc 123' }, 'cannot be sent'],
    [{ MALACHITE_MCP_URL: 'http://localhost/mcp', MALACHITE_AGENT_ID: 'ag_1' }, 'not both'],
  ])('refuse %o without repeating it', (variables, message) => {
    const read = (): Env => readEnv({ ...BASE, ...variables });
    expect(read).toThrow(message);
    expect(read).not.toThrow(/abc123|abc 123|malachite\.example|passwd/);
  });
});

describe('the example env file', () => {
  const example = parseEnv(readFileSync(resolve(__dirname, '..', '.env.example'), 'utf8'));

  test('holds no value of anyone: no token, key, owner or server', () => {
    for (const name of [
      'DISCORD_API_KEY',
      'AI_GATEWAY_API_KEY',
      'DISCORD_OWNER_ID',
      'MALACHITE_AGENT_ID',
      'MALACHITE_MCP_URL',
      'MALACHITE_MCP_TOKEN',
    ]) {
      expect(example[name], name).toBe('');
    }
  });

  test('is accepted once the two keys are filled in', () => {
    expect(readEnv({ ...example, ...BASE })).toMatchObject({ discordToken: 'token', ownerId: undefined });
  });
});
