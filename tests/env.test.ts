import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { describe, expect, test } from 'vitest';
import { type Env, malachiteSettings, readEnv } from '../src/env';

const BASE = { DISCORD_API_KEY: 'token', AI_GATEWAY_API_KEY: 'key' };

describe('settings of one host', () => {
  test('are all read from the environment', () => {
    expect(
      readEnv({
        ...BASE,
        DISCORD_OWNER_ID: ' 123456789012345678 ',
        MODEL_ID: 'vendor/model',
        MODEL_REASONING_EFFORT: 'low',
        MODEL_TOOL_REASONING_EFFORT: 'medium',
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
      model: { id: 'vendor/model', reasoningEffort: 'low', toolReasoningEffort: 'medium' },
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

  test.each([
    ['REPLY_MODE', 'openai'],
    ['PROFILES', 'false'],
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
    expect(readEnv(BASE).mlcPath).toBe('mlc');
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
