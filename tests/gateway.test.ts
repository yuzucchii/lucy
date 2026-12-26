import { describe, expect, test, vi } from 'vitest';
import { createGatewayClient, GatewayError, type ModelReply } from '../src/llm/gateway';

/** An answer the gateway refuses with, naming a wait when one is given. */
const busy = (status: number = 429, retryAfter?: string): Response =>
  Response.json(
    { error: { message: 'slow down' } },
    { status, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } },
  );
const answered = (): Response => Response.json({ choices: [{ message: { content: 'hi' } }] });

/** Asks a gateway that answers with `responses` in turn, and tells what was sent and waited for. */
function ask(responses: (Response | Error)[]): { reply: Promise<ModelReply>; sent: string[]; waited: number[] } {
  const sent: string[] = [];
  const waited: number[] = [];
  const complete = createGatewayClient({
    apiKey: 'dummy-key',
    model: 'some/model',
    reasoningEffort: 'none',
    baseUrl: 'https://gateway.example',
    maxTokens: 100,
    fetch: async (_url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      sent.push(String(init?.body));
      const next = responses.shift() ?? new Error('Asked more often than expected.');
      if (next instanceof Error) throw next;
      return next;
    },
    wait: async (milliseconds: number): Promise<void> => {
      waited.push(milliseconds);
    },
  });
  return { reply: complete([{ role: 'user', content: 'hello' }]), sent, waited };
}

describe('a gateway that is too busy', () => {
  test('is asked the same again after the seconds it names', async () => {
    const { reply, sent, waited } = ask([busy(429, '7'), answered()]);

    await expect(reply).resolves.toMatchObject({ content: 'hi' });
    expect(waited).toEqual([7_000]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  });

  test('may name the time as a date', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 12, 0, 0), toFake: ['Date'] });
    try {
      const { reply, waited } = ask([busy(429, 'Fri, 25 Dec 2026 12:00:05 GMT'), answered()]);
      await reply;
      expect(waited).toEqual([5_000]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('is given longer each time when it names no wait, and left after three repeats', async () => {
    const { reply, sent, waited } = ask([busy(429), busy(503), busy(504), busy(429)]);

    await expect(reply).rejects.toMatchObject({ status: 429 });
    await expect(reply).rejects.toThrow('slow down');
    expect(waited).toEqual([1_000, 2_000, 4_000]);
    expect(sent).toHaveLength(4);
  });

  test('is not waited for longer than half a minute', async () => {
    const { reply, waited } = ask([busy(429, '31')]);

    await expect(reply).rejects.toMatchObject({ status: 429 });
    expect(waited).toEqual([]);
  });

  test.each([400, 401, 402, 500])('is not what HTTP %i says, which is not repeated', async (status: number) => {
    const { reply, sent } = ask([busy(status)]);

    await expect(reply).rejects.toMatchObject({ status });
    expect(sent).toHaveLength(1);
  });

  test('that cannot be reached fails as the gateway does, without a repeat', async () => {
    const { reply, sent } = ask([new TypeError('fetch failed')]);

    await expect(reply).rejects.toThrow(GatewayError);
    await expect(reply).rejects.toThrow('fetch failed');
    expect(sent).toHaveLength(1);
  });
});
