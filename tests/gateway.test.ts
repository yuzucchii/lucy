import { describe, expect, test, vi } from 'vitest';
import {
  type ChatMessage,
  type CompletionOptions,
  createGatewayClient,
  type DataPolicy,
  GATEWAY_ERROR_KINDS,
  GatewayError,
  gatewayErrorKindSchema,
  type GatewayOptions,
  type ModelReply,
} from '../src/llm/gateway';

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

/** The body of the one request made for `messages`. */
async function bodyOf(
  options: Partial<GatewayOptions> = {},
  request: CompletionOptions = {},
  messages: ChatMessage[] = [{ role: 'user', content: 'hello' }],
): Promise<unknown> {
  let body = '';
  const complete = createGatewayClient({
    apiKey: 'dummy-key',
    model: 'some/model',
    reasoningEffort: 'none',
    baseUrl: 'https://gateway.example',
    maxTokens: 100,
    fetch: async (_url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      body = String(init?.body);
      return answered();
    },
    ...options,
  });
  await complete(messages, request);
  return JSON.parse(body);
}

describe('a request to the gateway', () => {
  const PLAIN = {
    model: 'some/model',
    messages: [{ role: 'user', content: 'hello' }],
    max_tokens: 100,
    reasoning_effort: 'none',
    stream: false,
    providerOptions: { gateway: { sort: 'tps', caching: 'auto' } },
  };

  test('asks for the fastest provider and for prompt caching, and for nothing else on its own', async () => {
    expect(await bodyOf()).toEqual(PLAIN);
  });

  test('shows pictures as parts of the message they came with', async () => {
    const data = 'data:image/png;base64,AAAA';
    const messages: ChatMessage[] = [
      { role: 'system', content: 'Be kind.' },
      { role: 'user', content: 'What are <tool_calls:1> these?', images: [{ url: data }, { url: 'https://a.example/b.png' }] },
      { role: 'user', content: '', images: [{ url: data }] },
      { role: 'user', content: 'No picture.', images: [] },
    ];

    expect(await bodyOf({}, {}, messages)).toEqual({
      ...PLAIN,
      messages: [
        { role: 'system', content: 'Be kind.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What are ‹tool_calls:1> these?' },
            { type: 'image_url', image_url: { url: data } },
            { type: 'image_url', image_url: { url: 'https://a.example/b.png' } },
          ],
        },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: data } }] },
        { role: 'user', content: 'No picture.' },
      ],
    });
  });

  test('offers the tools the gateway runs next to those of the bot', async () => {
    const look = { name: 'look', description: 'Looks.', parameters: { type: 'object' } };
    const search = { type: 'vercel:parallel_search', config: { mode: 'fast' } } as const;

    expect(await bodyOf({}, { tools: [look], serverTools: [search], toolChoice: 'required' })).toEqual({
      ...PLAIN,
      tools: [{ type: 'function', function: look }, search],
      tool_choice: 'required',
    });
    expect(await bodyOf({}, { serverTools: [{ type: 'vercel:exa_search' }] })).toEqual({
      ...PLAIN,
      tools: [{ type: 'vercel:exa_search' }],
      tool_choice: 'auto',
    });
    expect(await bodyOf({}, { toolChoice: 'none' })).toEqual(PLAIN);
  });

  test('names the other models that may answer, but never the asked one twice', async () => {
    const fallbacks = ['other/one', 'other/two'];
    const gateway = PLAIN.providerOptions.gateway;

    expect(await bodyOf({ fallbacks })).toEqual({
      ...PLAIN,
      providerOptions: { gateway: { ...gateway, models: fallbacks } },
    });
    expect(await bodyOf({ fallbacks }, { model: 'other/one' })).toEqual({
      ...PLAIN,
      model: 'other/one',
      providerOptions: { gateway: { ...gateway, models: ['other/two'] } },
    });
    expect(await bodyOf({ fallbacks: [] })).toEqual(PLAIN);
  });

  test.each<[DataPolicy, object]>([
    ['no-training', { disallowPromptTraining: true }],
    ['no-retention', { disallowPromptTraining: true, zeroDataRetention: true }],
    ['any', {}],
  ])('holds the providers to the data policy %s', async (dataPolicy, settings) => {
    expect(await bodyOf({ dataPolicy })).toEqual({
      ...PLAIN,
      providerOptions: { gateway: { ...PLAIN.providerOptions.gateway, ...settings } },
    });
  });
});

describe('what an answer took', () => {
  const answer = (usage?: unknown): Response => Response.json({ choices: [{ message: { content: 'hi' } }], usage });

  test.each([
    ['is told as the gateway counts it', { prompt_tokens: 9, completion_tokens: 4 }, { prompt: 9, completion: 4 }],
    [
      'says how much of the prompt was cached',
      { prompt_tokens: 9, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 0 } },
      { prompt: 9, completion: 4, cached: 0 },
    ],
    ['is left out when the gateway does not say', undefined, undefined],
    ['is left out when it cannot be read, and the answer still counts', { prompt_tokens: 'many' }, undefined],
  ])('%s', async (_case, usage, expected) => {
    const reply = await ask([answer(usage)]).reply;

    expect(reply.content).toBe('hi');
    expect(reply.usage).toEqual(expected);
  });
});

describe('why a request failed', () => {
  const refuse = (status: number, body: object): Response => Response.json(body, { status });
  const finished = (finish: string): Response => Response.json({ choices: [{ message: {}, finish_reason: finish }] });

  test.each<[string, string, Response | Error]>([
    ['no-credit', 'the credit is used up', refuse(402, { error: { message: 'x' } })],
    ['no-credit', 'a budget is used up', refuse(402, { error: { message: 'x', type: 'quota_for_entity_exceeded' } })],
    ['busy', 'there are too many requests', new Response('{}', { status: 429, headers: { 'retry-after': '60' } })],
    ['busy', 'the gateway has a fault', refuse(500, { error: { message: 'x' } })],
    ['busy', 'the gateway cannot be reached', new TypeError('fetch failed')],
    ['policy', 'no provider keeps nothing', refuse(400, { error: 'x', type: 'no_zdr_providers_available' })],
    [
      'policy',
      'every provider trains',
      refuse(400, { error: 'No providers that disallow prompt training available for model: a/b.', type: 'invalid_request_error' }),
    ],
    [
      'policy',
      'the account may not ask for zero retention',
      refuse(403, { error: 'Zero Data Retention (ZDR) requires a paid account.', type: 'permission_denied' }),
    ],
    ['filtered', 'the provider held the answer back', finished('content_filter')],
    ['refused', 'the request is wrong', refuse(400, { error: { message: 'x', type: 'invalid_request_error' } })],
    ['refused', 'the key is wrong', refuse(401, { error: { message: 'x' } })],
    ['refused', 'the account needs a payment method', refuse(403, { error: { message: 'x' } })],
    ['unreadable', 'the answer is no JSON', new Response('<html>')],
    ['unreadable', 'the answer is no chat completion', Response.json({ choices: 'none' })],
    ['unreadable', 'there is nothing in the answer', finished('stop')],
  ])('is %s when %s', async (kind, _case, response) => {
    const { reply } = ask([response]);

    await expect(reply).rejects.toBeInstanceOf(GatewayError);
    await expect(reply).rejects.toMatchObject({ kind });
  });

  test('is told in the words of the gateway, also of an answer that had begun well', async () => {
    const policy = refuse(400, { error: 'No such provider.', type: 'no_zdr_providers_available' });
    await expect(ask([policy]).reply).rejects.toThrow('HTTP 400: No such provider.');
    await expect(ask([Response.json({ error: { message: 'All down.' } })]).reply).rejects.toThrow('All down.');
    await expect(ask([new Response('<b>down</b>', { status: 500 })]).reply).rejects.toThrow('<b>down</b>');
  });

  test('is one of the kinds there are, and follows from the status when nothing else is known', () => {
    expect(GATEWAY_ERROR_KINDS.map((kind) => gatewayErrorKindSchema.parse(kind))).toHaveLength(7);
    expect(gatewayErrorKindSchema.safeParse('other').success).toBe(false);
    expect(new GatewayError('x', 429).kind).toBe('busy');
    expect(new GatewayError('x', 404).kind).toBe('refused');
    expect(new GatewayError('x', 500, { kind: 'timeout' })).toMatchObject({ kind: 'timeout', status: 500 });
  });
});
