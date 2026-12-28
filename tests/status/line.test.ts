import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_STATUS_TEXT } from '../../src/config';
import { BOT, OWNER, setup, type TestWorld } from '../fakeDiscord';

const gatewaySchema = z.object({ presences: z.array(z.unknown()) });

let world: TestWorld;
afterEach(async () => {
  vi.restoreAllMocks();
  await world.close();
});

/** Has Discord begin a new session with the bot. */
async function newSession(): Promise<void> {
  await world.bot.emit(
    'READY',
    { v: 10, user: { id: BOT, username: 'helper' }, guilds: [], session_id: 'session', application: { id: BOT, flags: 0 } },
    { updateCache: false },
  );
}

/** What the bot told Discord to show under its name, each time it did. */
function lines(): unknown[] {
  return gatewaySchema.parse(world.client.gateway).presences;
}

/** A custom status with this text. */
const showing = (state: string): object => ({
  since: null,
  activities: [{ name: 'Custom Status', type: 4, state }],
  status: 'online',
  afk: false,
});

describe('the line under the name of the bot', () => {
  test('is set anew for each session, because Discord forgets it with the old one', async () => {
    world = await setup({ statusText: 'Ask me about the lighthouse' });
    const newSessionOfHistory = vi.spyOn(world.services.history, 'newSession');
    expect(lines()).toEqual([]);

    await newSession();
    await newSession();

    expect(lines()).toEqual([showing('Ask me about the lighthouse'), showing('Ask me about the lighthouse')]);
    expect(newSessionOfHistory).toHaveBeenCalledTimes(2);
  });

  test('is the usual one when the host has set none', async () => {
    world = await setup();

    await newSession();

    expect(lines()).toEqual([showing(DEFAULT_STATUS_TEXT)]);
  });

  test.each(['', '  '])('is not set when it is empty: "%s"', async (statusText) => {
    world = await setup({ statusText });

    await newSession();

    expect(lines()).toEqual([]);
  });
});

test('a ready-made character that cannot be read is named in the log of the bot', async () => {
  const presetsPath = mkdtempSync(join(tmpdir(), 'souls-'));
  writeFileSync(join(presetsPath, 'broken.md'), 'no header');
  world = await setup({ presetsPath });
  const warned = vi.spyOn(world.client.logger, 'warn').mockReturnValue(undefined);

  await world.services.soul.characters(OWNER.id);

  expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Left the character broken\.md out: ./));
});
