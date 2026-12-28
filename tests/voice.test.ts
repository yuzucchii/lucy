import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { type IncomingFile, incomingFiles, VoiceReader } from '../src/files';
import { GatewayError, StoppedError } from '../src/llm/gateway';
import { createTranscriber, type Speech, type Transcribe, type TranscriberOptions } from '../src/llm/transcribe';
import { Refusal } from '../src/refusal';
import { setup } from './fakeDiscord';
import { type FakeFile, fakeFiles } from './fakeFiles';

const MB = 1024 * 1024;

describe('a voice message', () => {
  const files = fakeFiles();
  const voice = (more: Partial<FakeFile> = {}): IncomingFile => {
    const kept = files.put({ name: 'voice-message.ogg', data: 'OggS', contentType: 'audio/ogg', seconds: 4.2, ...more });
    const { filename, url, size, content_type: contentType, duration_secs: seconds } = kept;
    return { name: filename, url, size, contentType, seconds };
  };
  const listener = (text: string = 'hello') => vi.fn<Transcribe>().mockResolvedValue(text);
  const reader = (transcribe: Transcribe, request: typeof fetch = files.fetch): VoiceReader =>
    new VoiceReader({ transcribe, fetch: request });

  test('becomes what was said in it, without the space around', async () => {
    const transcribe = listener('  Where is the key?\n');
    const { signal } = new AbortController();

    expect(await reader(transcribe).hear(voice(), signal)).toBe('Where is the key?');

    const [[audio, given] = []] = transcribe.mock.calls;
    expect(audio?.mediaType).toBe('audio/ogg');
    expect(Buffer.from(audio?.data ?? []).toString()).toBe('OggS');
    expect(given).toBe(signal);
  });

  test('is named by its media type alone, without the codec', async () => {
    const transcribe = listener();

    await reader(transcribe).hear(voice({ contentType: 'Audio/OGG; codecs=opus' }));

    expect(transcribe.mock.calls[0]?.[0].mediaType).toBe('audio/ogg');
  });

  /** A recording of so many bytes. */
  const recording = (size: number): Buffer<ArrayBuffer> => Buffer.concat([Buffer.from('OggS')], size);

  test('may last 10 minutes and have 5 MB', async () => {
    const data = recording(5 * MB);

    expect(await reader(listener()).hear(voice({ seconds: 600, data }))).toBe('hello');
  });

  test.each<[string, Partial<FakeFile>, string]>([
    ['is no recording', { contentType: 'video/mp4' }, 'I can only listen to voice messages.'],
    ['does not say what it is', { contentType: undefined }, 'I can only listen to voice messages.'],
    ['does not say how long it is', { seconds: undefined }, 'I can only listen to voice messages.'],
    ['lasts longer than 10 minutes', { seconds: 600.1 }, 'I can listen to 10 minutes at most.'],
    ['says of its length what is no number', { seconds: Number.NaN }, 'I can listen to 10 minutes at most.'],
    ['has more than 5 MB', { size: 5 * MB + 1 }, 'I can listen to 5 MB at most.'],
  ])('is refused before anything is fetched when it %s', async (_, more, words) => {
    const transcribe = listener();
    const request = vi.fn(files.fetch);
    const hearing = reader(transcribe, request).hear(voice(more));

    await expect(hearing).rejects.toThrow(Refusal);
    await expect(hearing).rejects.toThrow(words);
    expect(request).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  test('is left while it arrives when it is bigger than it is said to be', async () => {
    const transcribe = listener();
    const hearing = reader(transcribe).hear(voice({ size: 4, seconds: 1, data: recording(5 * MB + 1) }));

    await expect(hearing).rejects.toThrow(Refusal);
    await expect(hearing).rejects.toThrow('I could not listen to that voice message: it is bigger than 5 MB.');
    expect(transcribe).not.toHaveBeenCalled();
  });

  test.each([
    ['another kind of sound', 'ID3 and the rest of an MP3'],
    ['a picture', '\x89PNG\r\n\x1a\n'],
    ['nothing', ''],
    ['such a recording behind other bytes', ' OggS'],
  ])('is not listened to when it is %s, whatever it is said to be', async (_, data) => {
    const transcribe = listener();
    const hearing = reader(transcribe).hear(voice({ data: Buffer.from(data, 'latin1') }));

    await expect(hearing).rejects.toThrow(Refusal);
    await expect(hearing).rejects.toThrow(
      'I could not listen to that voice message: it is not a recording that Discord made.',
    );
    expect(transcribe).not.toHaveBeenCalled();
  });

  test('is refused with the reason when Discord does not give it out, and fetched from nowhere else', async () => {
    const request = vi.fn(files.fetch);
    const elsewhere = { ...voice(), url: 'https://example.com/voice.ogg' };
    const gone = { ...voice(), url: 'https://cdn.discordapp.com/gone.ogg' };

    await expect(reader(listener(), request).hear(elsewhere)).rejects.toThrow('it is not a file that Discord keeps.');
    expect(request).not.toHaveBeenCalled();
    await expect(reader(listener(), request).hear(gone)).rejects.toThrow('Discord no longer gives it out.');
  });

  test('without any words is refused, and says what to do', async () => {
    const hearing = reader(listener(' \n')).hear(voice());

    await expect(hearing).rejects.toThrow(Refusal);
    await expect(hearing).rejects.toThrow('I could not make out any words');
  });

  test('fails as the model does, so that whoever asked is told why', async () => {
    const failure = new GatewayError('slow down', 429);

    await expect(reader(vi.fn<Transcribe>().mockRejectedValue(failure)).hear(voice())).rejects.toBe(failure);
  });

  test('is no longer listened to once that is stopped', async () => {
    const transcribe = listener();
    const stopped = AbortSignal.abort(new Error('Enough.'));

    await expect(reader(transcribe).hear(voice(), stopped)).rejects.toThrow('Enough.');
    // Also when there is something wrong with it.
    const elsewhere = { ...voice(), url: 'https://example.com/voice.ogg' };
    await expect(reader(transcribe).hear(elsewhere, stopped)).rejects.toThrow('Enough.');
    expect(transcribe).not.toHaveBeenCalled();
  });

  test('is heard as Discord sends it, by the services of the bot', async () => {
    const transcribe = listener('What time is it?');
    const world = await setup({ transcribe });
    try {
      const file = world.file({ name: 'voice-message.ogg', data: 'OggS', contentType: 'audio/ogg', seconds: 4.2 });
      const messageId = await world.post('', { attachments: [file] });
      const { attachments } = await world.client.messages.fetch(messageId, world.general.id);

      expect(await world.services.voice?.hear(incomingFiles(attachments)[0])).toBe('What time is it?');
    } finally {
      await world.close();
    }
  });
});

/** What the stand-in for the gateway does with one request. */
type Answer = (response: ServerResponse) => void;

/** One request that arrived at the gateway. */
interface Arrived {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: unknown;
}

const addressSchema = z.object({ port: z.number() });
let answers: Answer[];
let arrived: Arrived[];
let waited: number[];
const gateway = createServer((request: IncomingMessage, response: ServerResponse): void => {
  const chunks: Uint8Array[] = [];
  request.on('data', (chunk: Uint8Array): void => void chunks.push(chunk));
  request.on('end', (): void => {
    const { method, url, headers } = request;
    arrived.push({ method, url, headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    const answer = answers.shift();
    if (answer) answer(response);
    else response.writeHead(418).end();
  });
});

const says =
  (body: object | string, status: number = 200): Answer =>
  (response: ServerResponse): void => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
/** A whole answer, as the gateway describes it. */
const heard = (text: string): Answer =>
  says({ text, segments: [], language: 'en', durationInSeconds: 4.2, warnings: [] });
const busy =
  (status: number = 429, retryAfter?: string): Answer =>
  (response: ServerResponse): void => {
    if (retryAfter !== undefined) response.setHeader('retry-after', retryAfter);
    says({ error: { message: 'slow down' } }, status)(response);
  };

const SPEECH: Speech = { data: Buffer.from('OggS'), mediaType: 'audio/ogg' };

describe('turning speech into text', () => {
  beforeEach(async () => {
    answers = [];
    arrived = [];
    waited = [];
    await new Promise<void>((resolve: () => void): void => {
      gateway.listen(0, '127.0.0.1', resolve);
    });
  });
  afterEach(async () => {
    vi.useRealTimers();
    gateway.closeAllConnections();
    await new Promise<void>((resolve: () => void): void => {
      gateway.close(() => resolve());
    });
  });

  const transcriber = (more: Partial<TranscriberOptions> = {}): Transcribe =>
    createTranscriber({
      apiKey: 'dummy-key',
      baseUrl: `http://127.0.0.1:${addressSchema.parse(gateway.address()).port}/v1`,
      model: 'fake/listener',
      dataPolicy: 'no-training',
      wait: async (milliseconds: number): Promise<void> => {
        waited.push(milliseconds);
      },
      ...more,
    });

  test.each([
    ['no-training', { disallowPromptTraining: true }],
    ['no-retention', { disallowPromptTraining: true, zeroDataRetention: true }],
    ['any', {}],
  ] as const)('asks the gateway for it with the data policy %s', async (dataPolicy, settings) => {
    answers.push(heard('Hello there.'));

    expect(await transcriber({ dataPolicy })(SPEECH)).toBe('Hello there.');

    expect(arrived).toHaveLength(1);
    expect(arrived[0]).toMatchObject({
      method: 'POST',
      url: '/v4/ai/transcription-model',
      headers: {
        authorization: 'Bearer dummy-key',
        'content-type': 'application/json',
        'ai-gateway-protocol-version': '0.0.1',
        'ai-transcription-model-specification-version': '4',
        'ai-model-id': 'fake/listener',
      },
    });
    expect(arrived[0]?.body).toEqual({
      audio: Buffer.from('OggS').toString('base64'),
      mediaType: 'audio/ogg',
      providerOptions: { gateway: settings },
    });
  });

  test('gives an empty text when nothing was said, and asks no second time', async () => {
    answers.push(says({ text: '' }));

    expect(await transcriber()(SPEECH)).toBe('');
    expect(arrived).toHaveLength(1);
  });

  test.each([429, 502, 503, 504])('sends the same again after HTTP %i, after longer each time', async (status) => {
    answers.push(busy(status), busy(status), heard('Hello.'));

    expect(await transcriber()(SPEECH)).toBe('Hello.');
    expect(waited).toEqual([1_000, 2_000]);
    expect(arrived.map(({ body }) => body)).toEqual(Array(3).fill(arrived[0]?.body));
  });

  test('waits as long as the gateway asks for, as long as that is within its time', async () => {
    answers.push(busy(429, '40'), busy(503, '0'), heard('Hello.'));

    expect(await transcriber()(SPEECH)).toBe('Hello.');
    expect(waited).toEqual([40_000, 0]);
  });

  test('gives up at once when the gateway asks for more time than is left', async () => {
    answers.push(busy(429, '60'), heard('Too late.'));

    await expect(transcriber()(SPEECH)).rejects.toMatchObject({ name: 'GatewayError', kind: 'busy', status: 429 });
    expect(waited).toEqual([]);
    expect(arrived).toHaveLength(1);
  });

  test('gives up when the gateway is still busy after two repeats', async () => {
    answers.push(busy(), busy(), busy(), heard('Too late.'));

    await expect(transcriber()(SPEECH)).rejects.toMatchObject({ name: 'GatewayError', kind: 'busy', status: 429 });
    expect(arrived).toHaveLength(3);
  });

  test.each<[string, Answer, object]>([
    ['there is no credit', says({ error: { message: 'Pay first' } }, 402), { kind: 'no-credit', status: 402 }],
    [
      'no provider keeps to the data policy',
      says({ error: 'None left', type: 'no_zdr_providers_available' }, 400),
      { kind: 'policy', status: 400 },
    ],
    ['the gateway has a fault', says({ error: { message: 'It broke' } }, 500), { kind: 'busy', status: 500 }],
    ['the gateway cannot do it', says({ error: { message: 'Not here' } }, 501), { kind: 'busy', status: 501 }],
    ['the key is wrong', says({ error: { message: 'Who are you?' } }, 401), { kind: 'refused', status: 401 }],
    ['something else refuses', says('<h1>Not here</h1>', 404), { kind: 'refused', status: 404 }],
    ['the answer is empty', says(''), { kind: 'unreadable' }],
    ['the answer is broken off', says('{"text":"Hel'), { kind: 'unreadable' }],
    ['the answer holds no text', says({ segments: [] }), { kind: 'unreadable' }],
    ['the answer names a problem', says({ error: { message: 'It broke' } }), { kind: 'busy' }],
  ])('fails for good when %s', async (_, answer, problem) => {
    answers.push(answer, heard('Too late.'));

    await expect(transcriber()(SPEECH)).rejects.toMatchObject({ name: 'GatewayError', ...problem });
    expect(arrived).toHaveLength(1);
  });

  test('says what the gateway says, for the log', async () => {
    answers.push(says({ error: { message: 'No such model' } }, 404), says('<h1>Not here</h1>', 404), says('', 404));

    await expect(transcriber()(SPEECH)).rejects.toThrow('did not turn speech into text (HTTP 404): No such model');
    await expect(transcriber()(SPEECH)).rejects.toThrow('(HTTP 404): <h1>Not here</h1>');
    await expect(transcriber()(SPEECH)).rejects.toThrow(/\(HTTP 404\)$/);
  });

  test('leaves no timer behind, whatever comes of it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const giving = (response: Response): typeof fetch => () => Promise.resolve(response);

    await transcriber({ fetch: giving(Response.json({ text: 'Hello.' })) })(SPEECH);
    await expect(transcriber({ fetch: giving(new Response('', { status: 404 })) })(SPEECH)).rejects.toThrow('404');

    expect(vi.getTimerCount()).toBe(0);
  });

  test('does not send a recording again when there is no answer at all', async () => {
    answers.push((response: ServerResponse): void => void response.destroy(), heard('Too late.'));

    await expect(transcriber()(SPEECH)).rejects.toMatchObject({ name: 'GatewayError', kind: 'busy' });
    expect(arrived).toHaveLength(1);
  });

  test('takes 60 seconds at most', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const waiting = Promise.withResolvers<void>();
    answers.push((): void => waiting.resolve());
    const hearing = transcriber()(SPEECH);
    const settled = vi.fn();
    hearing.then(settled, settled);
    await waiting.promise;

    vi.advanceTimersByTime(59_999);
    await new Promise<void>((resolve: () => void): void => void setImmediate(resolve));
    expect(settled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    await expect(hearing).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
  });

  test('takes no longer than that in all when the gateway keeps it waiting', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answers.push(busy());
    // Node's own timer gives an error of its own when its signal ends it, and not the reason of the signal.
    const wait = async (milliseconds: number, signal: AbortSignal): Promise<void> => {
      vi.advanceTimersByTime(60_000);
      await sleep(milliseconds, undefined, { signal });
    };

    await expect(transcriber({ wait })(SPEECH)).rejects.toMatchObject({ name: 'GatewayError', kind: 'timeout' });
  });

  test('ends in the middle of the answer when it is stopped, and hangs up', async () => {
    const begun = Promise.withResolvers<void>();
    const hungUp = Promise.withResolvers<void>();
    answers.push((response: ServerResponse): void => {
      response.on('close', hungUp.resolve);
      response.write('{"text":', () => begun.resolve());
    });
    const stop = new AbortController();
    const hearing = transcriber()(SPEECH, stop.signal);
    await begun.promise;

    stop.abort();

    await expect(hearing).rejects.toThrow(StoppedError);
    await hungUp.promise;
    expect(arrived).toHaveLength(1);
  });

  test('ends while it waits for a busy gateway when it is stopped', async () => {
    const stop = new AbortController();
    answers.push((response: ServerResponse): void => {
      busy()(response);
      response.on('finish', (): void => void setImmediate((): void => stop.abort()));
    });

    // With the wait it has by itself.
    await expect(transcriber({ wait: undefined })(SPEECH, stop.signal)).rejects.toThrow(StoppedError);
    expect(arrived).toHaveLength(1);
  });

  test('sends nothing when it was stopped before', async () => {
    await expect(transcriber()(SPEECH, AbortSignal.abort())).rejects.toThrow(StoppedError);
    expect(arrived).toEqual([]);
  });
});
