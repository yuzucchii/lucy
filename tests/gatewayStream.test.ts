import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  type Complete,
  type CompletionOptions,
  createGatewayClient,
  GatewayError,
  type ModelReply,
  StoppedError,
  type ToolDefinition,
} from '../src/llm/gateway';

/** What the server does with one request. */
type Answer = (response: ServerResponse) => void | Promise<void>;

const addressSchema = z.object({ port: z.number() });
const bodySchema = z.looseObject({ stream: z.boolean() });

const server = createServer((request: IncomingMessage, response: ServerResponse): void => {
  handle(request, response).catch((error: unknown): void => {
    failures.push(error);
    response.destroy();
  });
});
let answers: Answer[];
let bodies: z.infer<typeof bodySchema>[];
let failures: unknown[];
let notes: string[];
let waited: number[];
let complete: Complete;

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) chunks.push(z.instanceof(Uint8Array).parse(chunk));
  bodies.push(bodySchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
  const answer = answers.shift();
  if (!answer) throw new Error('Asked more often than expected.');
  await answer(response);
}

beforeEach(async () => {
  answers = [];
  bodies = [];
  failures = [];
  notes = [];
  waited = [];
  await new Promise<void>((resolve: () => void): void => {
    server.listen(0, '127.0.0.1', resolve);
  });
  complete = createGatewayClient({
    apiKey: 'dummy-key',
    model: 'some/model',
    reasoningEffort: 'none',
    baseUrl: `http://127.0.0.1:${addressSchema.parse(server.address()).port}`,
    maxTokens: 100,
    onNote: (line: string): void => {
      notes.push(line);
    },
    wait: async (milliseconds: number): Promise<void> => {
      waited.push(milliseconds);
    },
  });
});

afterEach(async () => {
  vi.useRealTimers();
  server.closeAllConnections();
  await new Promise<void>((resolve: () => void): void => {
    server.close(resolve);
  });
  expect(failures).toEqual([]);
});

const HELLO = [{ role: 'user' as const, content: 'hello' }];
const TOOLS: ToolDefinition[] = [{ name: 'look', description: 'Looks.', parameters: { type: 'object' } }];

const event = (data: object): string => `data: ${JSON.stringify(data)}\n\n`;
const delta = (added: object, finish: string | null = null): string =>
  event({ choices: [{ index: 0, delta: added, finish_reason: finish }] });
const said = (content: string): string => delta({ content });
const FINISHED = delta({}, 'stop');
const DONE = 'data: [DONE]\n\n';

const open = (response: ServerResponse): void => {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.flushHeaders();
};
/** Answers with a stream whose parts arrive one by one, and ends it. */
const streams =
  (...parts: (string | Uint8Array)[]): Answer =>
  async (response: ServerResponse): Promise<void> => {
    open(response);
    for (const part of parts) {
      response.write(part);
      await nextTurn();
    }
    response.end();
  };
/** Answers with a stream that goes on after `parts` without another word. */
const stalls =
  (...parts: string[]): Answer =>
  (response: ServerResponse): void => {
    open(response);
    response.write(parts.join(''));
  };
/** Answers with a stream whose connection is lost after `parts`. */
const breaks =
  (...parts: string[]): Answer =>
  async (response: ServerResponse): Promise<void> => {
    await new Promise<void>((resolve: () => void): void => {
      open(response);
      response.write(parts.join('') || ':\n', resolve);
    });
    await nextTurn();
    response.destroy();
  };
const whole =
  (body: object, status: number = 200): Answer =>
  (response: ServerResponse): void => {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
const wholeText = (content: string): Answer => whole({ choices: [{ message: { content }, finish_reason: 'stop' }] });

/** Asks for a streamed answer, and keeps what `onText` was told. */
function follow(options: CompletionOptions = {}): { reply: Promise<ModelReply>; told: string[] } {
  const told: string[] = [];
  const reply = complete(HELLO, {
    ...options,
    onText: (text: string): void => {
      told.push(text);
      options.onText?.(text);
    },
  });
  return { reply, told };
}

/** Asks for a streamed answer that fails, and gives the error. */
async function failure(options: CompletionOptions = {}): Promise<{ error: unknown; told: string[] }> {
  const { reply, told } = follow(options);
  const error = await reply.then(
    (): never => {
      throw new Error('It should have failed.');
    },
    (cause: unknown): unknown => cause,
  );
  return { error, told };
}

describe('an answer that is streamed', () => {
  const thought = (added: object): string =>
    delta({ reasoning_details: [{ type: 'reasoning.text', index: 0, ...added }] });
  const STREAM = Buffer.from(
    [
      ': heartbeat\n\n',
      delta({ role: 'assistant', content: '' }),
      thought({ text: 'Look ' }),
      thought({ text: 'first.', signature: null }),
      thought({ text: '', signature: 'signed' }),
      said('Grüße 👋, '),
      ': heartbeat\r\n\r\n',
      said('1 <').replaceAll('\n', '\r\n'),
      said(' 2 and <tool'),
      said('s> is\u2028no call.').replaceAll('\n', '\r'),
      delta({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'look', arguments: '' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '{"at":' } }] }),
      delta({ tool_calls: [{ index: 1, id: 'call_2', function: { name: 'look', arguments: '{}' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '"üben"}' } }] }),
      delta({}, 'tool_calls'),
      event({ choices: [], usage: { prompt_tokens: 9, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 6 } } }),
      DONE,
    ].join(''),
  );
  const TOLD = ['Grüße 👋,', 'Grüße 👋, 1', 'Grüße 👋, 1 < 2 and', 'Grüße 👋, 1 < 2 and <tools> is\u2028no call.'];
  const calls = [
    { id: 'call_1', type: 'function', function: { name: 'look', arguments: '{"at":"üben"}' } },
    { id: 'call_2', type: 'function', function: { name: 'look', arguments: '{}' } },
  ];
  const message = {
    content: TOLD.at(-1),
    tool_calls: calls,
    reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Look first.', signature: 'signed' }],
  };
  const REPLY = {
    content: TOLD.at(-1),
    toolCalls: [
      { id: 'call_1', name: 'look', arguments: '{"at":"üben"}' },
      { id: 'call_2', name: 'look', arguments: '{}' },
    ],
    message: { role: 'assistant', ...message },
    usage: { prompt: 9, completion: 4, cached: 6 },
  };

  test('is the same wherever the network cuts its bytes', async () => {
    for (let cut = 1; cut < STREAM.length; cut++) {
      answers.push(streams(STREAM.subarray(0, cut), STREAM.subarray(cut)));
      const { reply, told } = follow({ tools: TOOLS });
      expect(await reply, `cut at ${cut}`).toEqual(REPLY);
      expect(told, `cut at ${cut}`).toEqual(TOLD);
    }
  });

  test('is the same when every byte comes alone', async () => {
    answers.push(streams(...Array.from(STREAM, (byte: number): Uint8Array => Uint8Array.of(byte))));
    const { reply, told } = follow({ tools: TOOLS });

    await expect(reply).resolves.toEqual(REPLY);
    expect(told).toEqual(TOLD);
  });

  test('gives the reply that the answer in one piece gives', async () => {
    const usage = { prompt_tokens: 9, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 6 } };
    answers.push(whole({ choices: [{ message, finish_reason: 'tool_calls' }], usage }));

    await expect(complete(HELLO, { tools: TOOLS })).resolves.toEqual(REPLY);
  });

  test('is asked for with its usage, by nobody but those who follow the text', async () => {
    answers.push(streams(said('hi'), FINISHED, DONE), wholeText('hi'));
    await follow().reply;
    await complete(HELLO);

    const same = {
      model: 'some/model',
      messages: HELLO,
      max_tokens: 100,
      reasoning_effort: 'none',
      providerOptions: { gateway: { sort: 'tps', caching: 'auto' } },
    };
    expect(bodies).toEqual([
      { ...same, stream: true, stream_options: { include_usage: true } },
      { ...same, stream: false },
    ]);
  });

  test('may still come in one piece: then the text is told once', async () => {
    answers.push(wholeText('All at once.'));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: 'All at once.' });
    expect(told).toEqual(['All at once.']);
  });

  test('keeps the thinking some models put in tags out of the text', async () => {
    answers.push(streams(said('<thi'), said('nk>Hm, <b'), said('> no.</think>\n\nY'), said('es.'), FINISHED, DONE));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: 'Yes.', message: { content: 'Yes.' } });
    expect(told).toEqual(['Y', 'Yes.']);
  });

  test('shows a thinking tag that is never closed: the model wrote about it', async () => {
    const text = '<think> is the tag it thinks in.';
    answers.push(streams(said(text), FINISHED, DONE), wholeText(text));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: text });
    expect(told).toEqual([text]);
    await expect(complete(HELLO)).resolves.toMatchObject({ content: text });
  });

  test('never shows the thinking of a model that reached its longest answer before it had finished', async () => {
    answers.push(streams(said('<think>First I'), said(' would'), delta({}, 'length'), DONE));
    const { error, told } = await failure();

    expect(error).toMatchObject({ name: 'GatewayError', kind: 'unreadable' });
    expect(told).toEqual([]);
  });

  test('puts tool calls in the order of their numbers, whichever began first', async () => {
    const call = (index: number, name: string): string =>
      delta({ tool_calls: [{ index, id: `call_${name}`, function: { name, arguments: '{}' } }] });
    answers.push(streams(call(1, 'second'), call(0, 'first'), delta({}, 'tool_calls'), DONE));

    const { toolCalls } = await follow({ tools: TOOLS }).reply;
    expect(toolCalls.map(({ name }): string => name)).toEqual(['first', 'second']);
  });

  test('keeps blocks of thinking apart that do not belong together', async () => {
    const thoughts = [
      { type: 'reasoning.summary', index: 0, summary: 'One' },
      { type: 'reasoning.summary', index: 1, summary: 'Two' },
      { type: 'reasoning.summary', index: 0, summary: ' and a half' },
      { type: 'reasoning.encrypted', index: 2, data: 'x' },
      { type: 'reasoning.encrypted', index: 2, data: 'y' },
      { type: 'reasoning.text', text: 'a' },
      { type: 'reasoning.text', text: 'b' },
    ];
    const events = thoughts.map((detail: object): string => delta({ reasoning_details: [detail] }));
    answers.push(streams(...events, said('ok'), FINISHED, DONE));

    expect((await follow().reply).message.reasoning_details).toEqual([
      { type: 'reasoning.summary', index: 0, summary: 'One and a half' },
      { type: 'reasoning.summary', index: 1, summary: 'Two' },
      { type: 'reasoning.encrypted', index: 2, data: 'x' },
      { type: 'reasoning.encrypted', index: 2, data: 'y' },
      { type: 'reasoning.text', text: 'ab' },
    ]);
  });
});

describe('a tool call written into a stream', () => {
  const BLOCK =
    '<tool_calls:61ab><tool_call:61ab>look<arg_key:61ab>at</arg_key:61ab><arg_value:61ab>"it"</arg_value:61ab></tool_call:61ab></tool_calls:61ab>';
  const letters = (text: string): string[] => Array.from(text, said);

  test('is run as a call, and no part of it is shown', async () => {
    answers.push(streams(...letters(`Look: <\n${BLOCK}`), FINISHED, DONE));
    const { reply, told } = follow({ tools: TOOLS });

    const { content, toolCalls } = await reply;
    expect(content).toBe('Look: <');
    expect(toolCalls).toMatchObject([{ name: 'look', arguments: '{"at":"it"}' }]);
    // The `<` of the text is held back until the line break shows that no tag begins with it.
    expect(told).toEqual(['L', 'Lo', 'Loo', 'Look', 'Look:', 'Look: <']);
  });

  test('is asked for again when it cannot be read, and the text starts over', async () => {
    const usage = event({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    answers.push(
      streams(said('Let me see. '), said(BLOCK.slice(0, -20)), FINISHED, usage, DONE),
      streams(said('It is '), said('there.'), FINISHED, usage, DONE),
    );
    const { reply, told } = follow({ tools: TOOLS });

    await expect(reply).resolves.toMatchObject({ content: 'It is there.', usage: { prompt: 20, completion: 10 } });
    expect(told).toEqual(['Let me see.', 'It is', 'It is there.']);
  });

  test('is never shown when the answer is cut off within it, wherever that is', async () => {
    for (let end = 1; end < BLOCK.length; end++) {
      const cut = streams(said('Hm. '), said(BLOCK.slice(0, end)), delta({}, 'length'), DONE);
      answers = [cut, cut, cut];
      const { reply, told } = follow({ tools: TOOLS });
      const content = await reply.then(
        (given: ModelReply): string => given.content,
        (error: unknown): string => (error instanceof GatewayError ? 'Hm.' : String(error)),
      );
      expect(content, BLOCK.slice(0, end)).toBe('Hm.');
      expect(told, BLOCK.slice(0, end)).toEqual(['Hm.']);
    }
  });

  test('costs no second request when the longest answer ends within its first tag: the text before it counts', async () => {
    for (const begun of ['<', '</tool_call', '<tool_calls:', '<tool_calls:61']) {
      answers = [streams(said('A long answer. '), said(begun), delta({}, 'length'), DONE)];
      const { reply, told } = follow({ tools: TOOLS });

      await expect(reply, begun).resolves.toMatchObject({ content: 'A long answer.', toolCalls: [] });
      expect(told, begun).toEqual(['A long answer.']);
    }
  });

  test('leaves a text alone that ends as a tag begins', async () => {
    answers.push(streams(said('Is 1 '), said('<'), FINISHED, DONE));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: 'Is 1 <' });
    expect(told).toEqual(['Is 1', 'Is 1 <']);
  });
});

describe('a stream that goes wrong', () => {
  test.each([
    ['said to be busy', { error: { message: 'All busy', type: 'rate_limit_exceeded' } }, 'busy'],
    ['without a type', { error: { message: 'All busy' } }, 'busy'],
    ['of another form', { error: { reason: 'All busy', type: 503 } }, 'busy'],
    ['with a status', { error: 'All busy', statusCode: 402 }, 'no-credit'],
    ['over the data policy', { error: 'All busy', type: 'no_zdr_providers_available', statusCode: 400 }, 'policy'],
  ])('with an error %s fails with its words, and is not asked for again', async (_case, chunk, kind) => {
    answers.push(streams(said('So '), said('far'), event(chunk)));
    const { error, told } = await failure();

    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ kind });
    expect(String(error)).toContain('All busy');
    expect(told).toEqual(['So', 'So far']);
    expect(bodies).toHaveLength(1);
  });

  test.each([
    ['no JSON', 'data: {"choices"\n\n'],
    ['no piece of an answer', event({ choices: 'none' })],
  ])('with an event that is %s cannot be read', async (_case, broken) => {
    answers.push(streams(said('So'), broken, FINISHED, DONE));

    expect((await failure()).error).toMatchObject({ name: 'GatewayError', kind: 'unreadable' });
  });

  test.each([
    ['without its closing line', [said('All of it.'), FINISHED]],
    ['without the last line break', [said('All of it.'), FINISHED.trimEnd()]],
  ])('is whole %s once the model has said that it is done', async (_case, parts) => {
    answers.push(streams(...parts));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: 'All of it.' });
    expect(told).toEqual(['All of it.']);
  });

  test('is whole when the connection is lost after the model has said that it is done', async () => {
    answers.push(breaks(said('All of it.'), FINISHED));

    await expect(follow().reply).resolves.toMatchObject({ content: 'All of it.' });
  });

  test.each([
    ['ends', streams(': heartbeat\n\n')],
    ['ends within an event', streams(said('Hello').slice(0, 40))],
    ['ends within a call', streams(delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'look' } }] }))],
    ['loses its connection', breaks()],
  ])('is asked for once more when it %s before any text', async (_case, broken) => {
    answers.push(broken, streams(said('Hello.'), FINISHED, DONE));
    const { reply, told } = follow();

    await expect(reply).resolves.toMatchObject({ content: 'Hello.' });
    expect(told).toEqual(['Hello.']);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
  });

  test('is not asked for a third time', async () => {
    answers.push(breaks(), breaks());

    expect((await failure()).error).toMatchObject({ name: 'GatewayError', kind: 'busy' });
    expect(bodies).toHaveLength(2);
  });

  test.each([
    ['ends', streams(said('So far'))],
    ['loses its connection', breaks(said('So far'))],
  ])('fails when it %s after text was shown', async (_case, broken) => {
    answers.push(broken);
    const { error, told } = await failure();

    expect(error).toMatchObject({ name: 'GatewayError', kind: 'busy' });
    expect(told).toEqual(['So far']);
    expect(bodies).toHaveLength(1);
  });

  test('is waited for as any other when the gateway is busy', async () => {
    answers.push(whole({ error: { message: 'slow down' } }, 429), streams(said('Hello.'), FINISHED, DONE));

    await expect(follow().reply).resolves.toMatchObject({ content: 'Hello.' });
    expect(waited).toEqual([1_000]);
  });
});

describe('a gateway that falls silent', () => {
  const clock = (): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  };
  /** Says whether `reply` is still waited for once everything that was due has happened. */
  const state = async (reply: Promise<ModelReply>): Promise<string> => {
    const over = (): string => 'over';
    const outcome = reply.then(over, over);
    await nextTurn();
    return Promise.race([outcome, nextTurn('waiting')]);
  };
  /** Resolves with the response once a request has come in and `parts` are on their way. */
  const arrival = (...parts: string[]): Promise<ServerResponse> =>
    new Promise<ServerResponse>((resolve: (response: ServerResponse) => void): void => {
      answers.push(async (response: ServerResponse): Promise<void> => {
        await stalls(...parts)(response);
        resolve(response);
      });
    });

  test('is given 60 seconds for its first line', async () => {
    clock();
    const arrived = arrival();
    const { reply } = follow();
    await arrived;

    vi.advanceTimersByTime(59_999);
    expect(await state(reply)).toBe('waiting');
    vi.advanceTimersByTime(1);
    await expect(reply).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
  });

  test('is given 45 seconds from one line to the next, and comments count', async () => {
    clock();
    let heard = (): void => {};
    const text = new Promise<void>((resolve: () => void): void => {
      heard = resolve;
    });
    const arrived = arrival(said('So far'));
    const { reply, told } = follow({ onText: (): void => heard() });
    const response = await arrived;
    await text;

    vi.advanceTimersByTime(44_000);
    response.write(': heartbeat\n\n');
    // The comment is heard when the text after it is.
    const more = new Promise<void>((resolve: () => void): void => {
      heard = resolve;
    });
    response.write(said(' so good'));
    await more;
    vi.advanceTimersByTime(44_999);
    expect(await state(reply)).toBe('waiting');
    vi.advanceTimersByTime(1);
    await expect(reply).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
    expect(told).toEqual(['So far', 'So far so good']);
  });

  test('has five minutes for a whole stream', async () => {
    clock();
    let heard = (): void => {};
    const arrived = arrival();
    const { reply } = follow({ onText: (): void => heard() });
    const response = await arrived;
    for (let part = 0; part < 9; part++) {
      const told = new Promise<void>((resolve: () => void): void => {
        heard = resolve;
      });
      response.write(said(`${part}`));
      await told;
      vi.advanceTimersByTime(33_000);
    }

    vi.advanceTimersByTime(2_999);
    expect(await state(reply)).toBe('waiting');
    vi.advanceTimersByTime(1);
    await expect(reply).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
  });

  test('need not say more once the model has said that it is done', async () => {
    clock();
    let heard = (): void => {};
    const text = new Promise<void>((resolve: () => void): void => {
      heard = resolve;
    });
    const arrived = arrival(said('All of it.'), FINISHED);
    const { reply } = follow({ onText: (): void => heard() });
    await arrived;
    await text;

    vi.advanceTimersByTime(45_000);
    await expect(reply).resolves.toMatchObject({ content: 'All of it.' });
  });

  test('has two minutes for an answer in one piece', async () => {
    clock();
    const arrived = arrival();
    const reply = complete(HELLO);
    await arrived;

    vi.advanceTimersByTime(119_999);
    expect(await state(reply)).toBe('waiting');
    vi.advanceTimersByTime(1);
    await expect(reply).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
  });
});

describe('a gateway that refuses to stream', () => {
  const refuses = whole({ error: { message: 'stream is not\nsupported', type: 'invalid_request_error' } }, 400);

  test('is asked for the answer in one piece, from then on at once, and the log hears of it once', async () => {
    answers.push(refuses, wholeText('One.'), wholeText('Two.'));
    const first = follow();
    await expect(first.reply).resolves.toMatchObject({ content: 'One.' });
    const second = follow();
    await expect(second.reply).resolves.toMatchObject({ content: 'Two.' });

    expect([first.told, second.told]).toEqual([['One.'], ['Two.']]);
    expect(bodies.map(({ stream }) => stream)).toEqual([true, false, false]);
    expect(bodies[1]).not.toHaveProperty('stream_options');
    expect(notes).toEqual([expect.stringContaining('stream is not supported')]);
  });

  test('is still asked to stream when it was the request it did not like', async () => {
    answers.push(refuses, whole({ error: { message: 'too long' } }, 400), streams(said('Hi.'), FINISHED, DONE));

    const { error } = await failure();
    expect(error).toMatchObject({ kind: 'refused', status: 400 });
    expect(String(error)).toContain('too long');
    await expect(follow().reply).resolves.toMatchObject({ content: 'Hi.' });
    expect(bodies.map(({ stream }) => stream)).toEqual([true, false, true]);
    expect(notes).toEqual([]);
  });

  test.each([
    [400, { error: 'No providers that disallow prompt training available for model: a/b.', type: 'invalid_request_error' }],
    [400, { error: 'No ZDR providers available for model: a/b.', type: 'no_zdr_providers_available' }],
    [402, { error: { message: 'No credit.' } }],
  ])('is not asked a second time over HTTP %i when it says %o', async (status, body) => {
    answers.push(whole(body, status));

    expect((await failure()).error).toMatchObject({ status, kind: status === 402 ? 'no-credit' : 'policy' });
    expect(bodies).toHaveLength(1);
  });
});

describe('a request that is stopped', () => {
  /** Answers with `answer` and tells when the client has let go of the request. */
  const closing = (answer: Answer): Promise<number> =>
    new Promise<number>((resolve: (at: number) => void): void => {
      answers.push((response: ServerResponse) => {
        response.on('close', (): void => resolve(performance.now()));
        return answer(response);
      });
    });

  test('ends at the server within 100 ms and gives the text so far', async () => {
    const closed = closing(stalls(said('So '), said('far <tool_ca')));
    const stop = new AbortController();
    let stoppedAt = Infinity;
    const { error } = await failure({
      signal: stop.signal,
      onText: (text: string): void => {
        if (text !== 'So far') return;
        stoppedAt = performance.now();
        stop.abort();
      },
    });

    expect(performance.now() - stoppedAt).toBeLessThan(100);
    expect((await closed) - stoppedAt).toBeLessThan(100);
    expect(error).toBeInstanceOf(StoppedError);
    expect(error).toMatchObject({ text: 'So far' });
  });

  test('tells no more of what had already arrived', async () => {
    answers.push(streams([said('One'), said(' two'), said(' three'), FINISHED, DONE].join('')));
    const stop = new AbortController();
    const { error, told } = await failure({ signal: stop.signal, onText: (): void => stop.abort() });

    expect(error).toMatchObject({ name: 'StoppedError', text: 'One' });
    expect(told).toEqual(['One']);
  });

  test('is stopped too when that happens as the last of the text is told', async () => {
    // The `<` is only told once the answer is complete, because a tag might have begun with it.
    answers.push(streams(said('Is 1 '), said('<'), FINISHED, DONE));
    const stop = new AbortController();
    const { error, told } = await failure({
      signal: stop.signal,
      onText: (text: string): void => {
        if (text.endsWith('<')) stop.abort();
      },
    });

    expect(error).toMatchObject({ name: 'StoppedError', text: 'Is 1 <' });
    expect(told).toEqual(['Is 1', 'Is 1 <']);
  });

  test('tells no more of a last event that came without its line break', async () => {
    answers.push(streams(`${said('One')}${delta({ content: ' two <' }, 'stop').trimEnd()}`));
    const stop = new AbortController();
    const { error, told } = await failure({
      signal: stop.signal,
      onText: (text: string): void => {
        if (text.endsWith('two')) stop.abort();
      },
    });

    expect(error).toMatchObject({ name: 'StoppedError', text: 'One two' });
    expect(told).toEqual(['One', 'One two']);
  });

  test('ends the same way when the answer was to come in one piece', async () => {
    const stop = new AbortController();
    const closed = closing((): void => stop.abort());
    const reply = complete(HELLO, { signal: stop.signal });

    await expect(reply).rejects.toMatchObject({ name: 'StoppedError', text: '' });
    await closed;
  });

  test('is never made when it was stopped before', async () => {
    const { error, told } = await failure({ signal: AbortSignal.abort() });

    expect(error).toMatchObject({ name: 'StoppedError', text: '' });
    expect([bodies, told]).toEqual([[], []]);
  });

  test('does not wait for a busy gateway any longer', async () => {
    const stop = new AbortController();
    const { port } = addressSchema.parse(server.address());
    const patient = createGatewayClient({
      apiKey: 'dummy-key',
      model: 'some/model',
      reasoningEffort: 'none',
      baseUrl: `http://127.0.0.1:${port}`,
      maxTokens: 100,
    });
    answers.push((response: ServerResponse): void => {
      response.on('finish', (): unknown => setTimeout((): void => stop.abort(), 20));
      response.writeHead(429, { 'retry-after': '20' }).end('{}');
    });

    const asked = performance.now();
    await expect(patient(HELLO, { signal: stop.signal })).rejects.toBeInstanceOf(StoppedError);
    expect(performance.now() - asked).toBeLessThan(5_000);
    expect(bodies).toHaveLength(1);
  });

  test('ends too when the one who follows it fails, with the error of that one', async () => {
    const closed = closing(stalls(said('So far')));
    const broken = new Error('Nobody is listening.');
    const { error } = await failure({
      onText: (): void => {
        throw broken;
      },
    });

    expect(error).toBe(broken);
    await closed;
  });

  test('leaves other requests alone', async () => {
    const stop = new AbortController();
    answers.push(stalls(said('So far')), streams(said('Fine.'), FINISHED, DONE));
    await failure({ signal: stop.signal, onText: (): void => stop.abort() });

    await expect(follow().reply).resolves.toMatchObject({ content: 'Fine.' });
  });
});
