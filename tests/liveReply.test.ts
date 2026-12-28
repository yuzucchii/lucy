import { ActionRow, AttachmentBuilder, Button, ButtonStyle, SeyfertError } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  type LivePost,
  type LiveReply,
  type LiveReplyOptions,
  liveReply,
  type NewPost,
} from '../src/discord/liveReply';
import { NO_MENTIONS, type Reply } from '../src/discord/reply';
import { splitMessage } from '../src/discord/split';

const EVERY_MS = 1_100;
const STOP = [
  new ActionRow<Button>().addComponents(new Button().setCustomId('stop').setLabel('Stop').setStyle(ButtonStyle.Danger)),
];

/** One request to the channel, whether or not it was carried out. */
interface Write {
  kind: 'post' | 'edit' | 'remove';
  /** When it was sent, in milliseconds since the test began. */
  at: number;
  /** The message, by the order of posting. */
  message: number;
  content: string;
  /** Whom it may ping; undefined for a removal. */
  mentions?: Reply['allowed_mentions'];
}

interface Message {
  number: number;
  reply: Reply;
  /** What it was posted with, by which Discord knows it again. */
  nonce?: string;
}

/** A channel that keeps what a live reply writes. */
interface Channel {
  live: LiveReply;
  /** The messages that stand in it, in order. */
  messages: Message[];
  writes: Write[];
  /** The index each message was posted with. */
  indexes: number[];
  failures: unknown[];
  /** How long each write takes. */
  latencyMs: number;
  /** What the next writes are refused with; the last one stays in force while `refuseAll` is set. */
  refuse: Error[];
  refuseAll: Error | undefined;
  /** Whether a post that is refused stands there all the same: Discord has made it, and only its answer got lost. */
  loses: boolean;
}

const say = (content: string, more: Partial<Reply> = {}): Reply => ({ content, allowed_mentions: NO_MENTIONS, ...more });
const refusal = (status: number): SeyfertError => new SeyfertError('API_REFUSED', { metadata: { status } });

/** What a test sets. */
interface ChannelOptions extends Pick<LiveReplyOptions, 'controls' | 'everyMs' | 'mayWrite' | 'begun'> {
  /** What a message says that stands there before the answer, which is written over it. */
  before?: string;
}

function openChannel({ before, ...options }: ChannelOptions = { controls: STOP }): Channel {
  const began = Date.now();
  let posted = 0;
  const carryOut = async (write: Omit<Write, 'at'>, work: () => void): Promise<void> => {
    channel.writes.push({ ...write, at: Date.now() - began });
    if (channel.latencyMs) {
      await new Promise<void>((resolve: () => void): void => {
        setTimeout(resolve, channel.latencyMs);
      });
    }
    const refused = channel.refuse.shift() ?? channel.refuseAll;
    if (!refused || (channel.loses && write.kind === 'post')) work();
    if (refused) throw refused;
  };
  const find = (number: number): Message => {
    const found = channel.messages.find((message: Message): boolean => message.number === number);
    if (!found) throw refusal(404);
    return found;
  };
  const postOf = (number: number): LivePost => ({
    edit: (next: Reply) =>
      carryOut(
        { kind: 'edit', message: number, content: next.content, mentions: next.allowed_mentions },
        (): void => {
          const message = find(number);
          message.reply = { ...message.reply, ...next };
        },
      ),
    remove: () =>
      carryOut({ kind: 'remove', message: number, content: '' }, (): void => {
        channel.messages.splice(channel.messages.indexOf(find(number)), 1);
      }),
  });
  const live = liveReply({
    ...options,
    over: before === undefined ? undefined : postOf(posted++),
    failed: (error: unknown): void => {
      channel.failures.push(error);
    },
    post: async (reply: Reply, index: number, nonce?: string): Promise<NewPost> => {
      const known = channel.messages.find((message: Message): boolean => message.nonce === nonce);
      const number = known?.number ?? posted++;
      const { content, allowed_mentions: mentions } = reply;
      await carryOut({ kind: 'post', message: number, content, mentions }, (): void => {
        if (known) return;
        channel.messages.push({ number, reply, nonce });
        channel.indexes.push(index);
      });
      const { reply: now } = find(number);
      const holds = { content: now.content, buttons: !!now.components?.length, files: !!now.files?.length };
      return { ...postOf(number), holds };
    },
  });
  const channel: Channel = {
    live,
    messages: before === undefined ? [] : [{ number: 0, reply: { ...say(before), components: STOP } }],
    writes: [],
    indexes: [],
    failures: [],
    latencyMs: 0,
    refuse: [],
    refuseAll: undefined,
    loses: false,
  };
  return channel;
}

const contents = ({ messages }: Channel): string[] => messages.map(({ reply }: Message): string => reply.content);
/** For each message, whether it has the controls. */
const controlled = ({ messages }: Channel): boolean[] =>
  messages.map(({ reply }: Message): boolean => Boolean(reply.components?.length));
const pass = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};
/** Lines of 50 characters with their breaks, `length` characters in all. */
const longText = (length: number): string =>
  Array.from({ length: length / 50 }, (_: unknown, i: number): string => `${i} `.padEnd(49, 'x')).join('\n');

const LONG_ENOUGH = 'These are over 24 characters.';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the first message', () => {
  test('is the final one when everything arrives before the first write', async () => {
    const channel = openChannel();
    channel.live.status('Reading');
    channel.live.text(LONG_ENOUGH);
    await channel.live.finish([say('Done.'), say('More.')]);
    await pass(10_000);

    expect(channel.writes.map(({ kind, content }: Write) => [kind, content])).toEqual([
      ['post', 'Done.'],
      ['post', 'More.'],
    ]);
    expect(channel.indexes).toEqual([0, 1]);
  });

  test('comes as soon as there are 24 characters', async () => {
    const channel = openChannel();
    channel.live.text('x'.repeat(23));
    await pass(100);
    expect(channel.writes).toEqual([]);

    channel.live.text('x'.repeat(24));
    await pass(0);
    expect(contents(channel)).toEqual(['x'.repeat(24)]);
  });

  test('comes 400 ms after the first text when that stays short', async () => {
    const channel = openChannel();
    channel.live.text('H');
    await pass(300);
    channel.live.text('Hi');
    await pass(99);
    expect(channel.writes).toEqual([]);

    await pass(1);
    expect(contents(channel)).toEqual(['Hi']);
  });

  test('is a status only when no text comes for 700 ms', async () => {
    const slow = openChannel();
    slow.live.status('Reading');
    await pass(300);
    slow.live.status('Searching');
    await pass(399);
    expect(slow.writes).toEqual([]);
    await pass(1);
    expect(contents(slow)).toEqual(['-# Searching']);

    const quick = openChannel();
    quick.live.status('Reading');
    await pass(600);
    quick.live.text('Hi');
    await pass(400);
    expect(quick.writes.map(({ content }: Write) => content)).toEqual(['Hi']);
  });

  test('does not come for an empty text, which leaves a status as it is', async () => {
    const channel = openChannel();
    channel.live.text('');
    channel.live.text(' \n');
    await pass(5_000);
    expect(channel.writes).toEqual([]);

    channel.live.status('Reading');
    channel.live.text('');
    await pass(700);
    expect(contents(channel)).toEqual(['-# Reading']);
  });

  test('gets the controls with the second write', async () => {
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    expect(controlled(channel)).toEqual([false]);

    await pass(EVERY_MS);
    expect(controlled(channel)).toEqual([true]);
    await pass(10_000);
    expect(channel.writes).toHaveLength(2);
  });
});

describe('while the answer is written', () => {
  test('no post and no edit may ping anybody', async () => {
    const channel = openChannel();
    channel.live.status('Asking @everyone');
    await pass(700);
    channel.live.text(`@everyone ${longText(3_000)}`);
    await pass(5 * EVERY_MS);

    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['post', 'edit', 'post']);
    for (const { mentions } of channel.writes) expect(mentions).toEqual({ parse: [] });
  });

  test('the time between two writes is the one that was asked for', async () => {
    const channel = openChannel({ everyMs: 300 });
    for (let i = 0; i < 10; i++) {
      channel.live.text(`${LONG_ENOUGH} ${i}`);
      await pass(100);
    }
    expect(channel.writes.map(({ at }: Write) => at)).toEqual([0, 300, 600, 900]);
  });

  test('nothing is added under the text when there are no controls', async () => {
    const channel = openChannel({});
    channel.live.text(LONG_ENOUGH);
    await pass(10_000);
    expect(channel.writes).toHaveLength(1);

    channel.live.text(`${LONG_ENOUGH} And more.`);
    await pass(10_000);
    expect(channel.writes).toHaveLength(2);
    expect(controlled(channel)).toEqual([false]);
  });

  test('a clock that is set back does not hold the answer up', async () => {
    const channel = openChannel();
    channel.live.text('Hi');
    vi.setSystemTime(-3_600_000);
    await pass(400);
    expect(contents(channel)).toEqual(['Hi']);

    channel.live.text(LONG_ENOUGH);
    vi.setSystemTime(-3_600_000);
    await pass(EVERY_MS);
    expect(contents(channel)).toEqual([LONG_ENOUGH]);
  });

  test('a status of 300 characters is shortened', async () => {
    const channel = openChannel();
    channel.live.status('x'.repeat(300));
    await pass(700);
    expect(contents(channel)).toEqual([`-# ${'x'.repeat(200)}…`]);
  });

  test('a flood of 500 updates makes one write per interval, each with the newest state', async () => {
    const channel = openChannel();
    let whole = LONG_ENOUGH;
    for (let i = 0; i < 500; i++) {
      whole += ` ${i}`;
      channel.live.text(whole);
      await pass(10);
      const last = channel.writes.at(-1);
      if (last && last.at === (i + 1) * 10) expect(last.content).toBe(whole);
    }

    const times = channel.writes.map(({ at }: Write) => at);
    expect(times).toEqual([0, 1_100, 2_200, 3_300, 4_400]);
    await pass(EVERY_MS);
    expect(contents(channel)).toEqual([whole]);
  });

  test('updates that come faster than any timer do not put a write off', async () => {
    vi.useRealTimers();
    const channel = openChannel();
    const until = Date.now() + 100;
    while (Date.now() < until && !channel.writes.length) {
      channel.live.text(`${LONG_ENOUGH} ${Date.now()}`);
      await new Promise<void>((resolve: () => void): void => {
        setImmediate(resolve);
      });
    }
    expect(channel.writes).toHaveLength(1);
    await channel.live.discard();
  });

  test('one write is under way at a time, and only the newest state follows it', async () => {
    const channel = openChannel();
    channel.latencyMs = 3_000;
    channel.live.text(`${LONG_ENOUGH} 1`);
    await pass(1_000);
    channel.live.text(`${LONG_ENOUGH} 2`);
    await pass(1_500);
    channel.live.text(`${LONG_ENOUGH} 3`);
    await pass(499);
    expect(channel.writes).toHaveLength(1);

    await pass(1 + EVERY_MS + 3_000);
    expect(channel.writes.map(({ content }: Write) => content)).toEqual([`${LONG_ENOUGH} 1`, `${LONG_ENOUGH} 3`]);
  });

  test('a status stands under the text until the next text replaces both', async () => {
    const channel = openChannel();
    channel.live.status('Reading\nthe channel');
    await pass(700);
    const seen = [contents(channel)];
    const steps = [
      (): void => channel.live.text('Let me look.'),
      (): void => channel.live.status('Searching'),
      (): void => channel.live.text('Found it.'),
      (): void => channel.live.status('Checking'),
    ];
    for (const step of steps) {
      step();
      await pass(EVERY_MS);
      seen.push(contents(channel));
    }

    expect(seen).toEqual([
      ['-# Reading the channel'],
      ['Let me look.'],
      ['Let me look.\n-# Searching'],
      ['Found it.'],
      ['Found it.\n-# Checking'],
    ]);
  });

  test('a code block that is still open is closed, above the status too', async () => {
    const channel = openChannel();
    channel.live.text('Like this one here:\n```ts\nconst a = 1;');
    await pass(0);
    expect(contents(channel)).toEqual(['Like this one here:\n```ts\nconst a = 1;\n```']);

    channel.live.status('Checking');
    await pass(EVERY_MS);
    expect(contents(channel)).toEqual(['Like this one here:\n```ts\nconst a = 1;\n```\n-# Checking']);

    channel.live.text('> ```\n> quoted');
    await pass(EVERY_MS);
    expect(contents(channel)).toEqual(['> ```\n> quoted\n> ```']);
  });

  test('5,000 characters grow over three messages, with the controls under the newest', async () => {
    const channel = openChannel();
    const whole = longText(5_000);
    for (let length = 100; length <= whole.length; length += 100) {
      channel.live.text(whole.slice(0, length));
      await pass(300);
      expect(controlled(channel).slice(0, -1)).not.toContain(true);
    }
    channel.live.text(whole);
    await pass(3 * EVERY_MS);

    expect(contents(channel)).toEqual(splitMessage(whole));
    expect(controlled(channel)).toEqual([false, false, true]);
    expect(channel.indexes).toEqual([0, 1, 2]);
    // Once the next message stands, an earlier one that is finished is not written again.
    const second = channel.writes.findIndex(({ message }: Write) => message === 1);
    expect(channel.writes.slice(second).some(({ message }: Write) => message === 0)).toBe(false);
    for (const [index, write] of channel.writes.slice(1).entries()) {
      expect(write.at - channel.writes[index].at).toBeGreaterThanOrEqual(EVERY_MS);
    }

    await channel.live.finish(splitMessage(whole).map((content: string): Reply => say(content)));
    expect(contents(channel)).toEqual(splitMessage(whole));
    expect(controlled(channel)).toEqual([false, false, false]);
  });

  test('a text that gets shorter takes its surplus messages away', async () => {
    const channel = openChannel();
    channel.live.text(longText(5_000));
    await pass(3 * EVERY_MS);
    expect(channel.messages).toHaveLength(3);

    channel.live.text('Something else.');
    await pass(3 * EVERY_MS);
    expect(contents(channel)).toEqual(['Something else.']);
    expect(controlled(channel)).toEqual([true]);
  });
});

describe('when Discord refuses', () => {
  test('a message somebody deleted is posted anew, and what followed it after it', async () => {
    const channel = openChannel();
    channel.live.text(longText(3_000));
    await pass(2 * EVERY_MS);
    channel.messages.shift();

    const changed = longText(3_000).replaceAll('x', 'y');
    channel.live.text(changed);
    await pass(5 * EVERY_MS);

    expect(contents(channel)).toEqual(splitMessage(changed));
    expect(channel.failures).toEqual([expect.any(SeyfertError)]);
  });

  test('the first message, when somebody deleted it, is posted anew as the first one', async () => {
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    channel.messages.pop();
    channel.live.text(`${LONG_ENOUGH} And more.`);
    await pass(3 * EVERY_MS);

    expect(contents(channel)).toEqual([`${LONG_ENOUGH} And more.`]);
    expect(channel.indexes).toEqual([0, 0]);
  });

  test('the pause between two tries grows to 32 intervals and no further', async () => {
    const channel = openChannel();
    channel.refuseAll = refusal(403);
    channel.live.text(LONG_ENOUGH);
    await pass(EVERY_MS * 127);
    expect(channel.writes.map(({ at }: Write) => at / EVERY_MS)).toEqual([0, 1, 3, 7, 15, 31, 63, 95, 127]);
  });

  test('a write that goes through makes the pause one interval again', async () => {
    const channel = openChannel();
    channel.refuse = [refusal(500), refusal(500), refusal(500)];
    channel.live.text(LONG_ENOUGH);
    await pass(7 * EVERY_MS);
    channel.refuse = [refusal(500)];
    channel.live.text(`${LONG_ENOUGH} And more.`);
    await pass(2 * EVERY_MS);
    expect(channel.writes.map(({ at }: Write) => at / EVERY_MS)).toEqual([0, 1, 3, 7, 8, 9]);
  });

  test('interim writes are tried again after ever longer pauses, and each refusal is told', async () => {
    const channel = openChannel();
    channel.refuseAll = refusal(403);
    channel.live.text(LONG_ENOUGH);
    await pass(EVERY_MS * 7);
    expect(channel.writes.map(({ at }: Write) => at / EVERY_MS)).toEqual([0, 1, 3, 7]);
    expect(channel.failures).toHaveLength(4);

    channel.refuseAll = undefined;
    await channel.live.finish([say('Done.')]);
    expect(contents(channel)).toEqual(['Done.']);
  });

  test('the final write, that failure is thrown', async () => {
    const channel = openChannel();
    channel.refuseAll = refusal(403);
    channel.live.text(LONG_ENOUGH);
    await pass(0);

    await expect(channel.live.finish([say('Done.')])).rejects.toBe(channel.refuseAll);
    expect(channel.failures).toHaveLength(1);
  });

  test('an edit that failed, the final text is written even if it is what stood there before', async () => {
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    channel.live.text(`${LONG_ENOUGH} And more.`);
    channel.refuse = [new Error('No answer in time')];
    await pass(EVERY_MS);
    await channel.live.finish([say(LONG_ENOUGH)]);

    expect(channel.writes.at(-1)).toMatchObject({ kind: 'edit', content: LONG_ENOUGH });
    expect(channel.writes).toHaveLength(3);
  });
});

describe('a message that Discord has, though it said that posting it failed,', () => {
  const FILES = [new AttachmentBuilder().setName('a.txt').setFile('buffer', Buffer.from('a'))];
  /** Has the next post stand there and fail all the same. */
  const loseNext = (channel: Channel): void => {
    channel.loses = true;
    channel.refuse = [refusal(500)];
  };

  test('is the one in which the answer goes on', async () => {
    const channel = openChannel();
    loseNext(channel);
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    channel.live.text(`${LONG_ENOUGH} And more.`);
    await pass(2 * EVERY_MS);
    expect(contents(channel)).toEqual([`${LONG_ENOUGH} And more.`]);

    await channel.live.finish([say('Done.')]);
    expect(contents(channel)).toEqual(['Done.']);
  });

  test('is left alone when it is the final one', async () => {
    const channel = openChannel();
    loseNext(channel);
    await expect(channel.live.finish([say('Done.')])).rejects.toBeInstanceOf(SeyfertError);
    await channel.live.finish([say('Done.')]);

    expect(contents(channel)).toEqual(['Done.']);
    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['post', 'post']);
  });

  test('loses its buttons and gets the files of the final one', async () => {
    const whole = longText(3_000);
    const channel = openChannel();
    channel.live.text(whole);
    await pass(0);
    loseNext(channel);
    await pass(EVERY_MS);
    expect(controlled(channel)).toEqual([false, true]);

    const [first, second] = splitMessage(whole);
    await channel.live.finish([say(first), say(second, { files: FILES })]);

    expect(contents(channel)).toEqual([first, second]);
    expect(controlled(channel)).toEqual([false, false]);
    expect(channel.messages.map(({ reply }: Message) => reply.files)).toEqual([undefined, FILES]);
  });

  test('goes when it has files and the final one has none', async () => {
    const channel = openChannel();
    loseNext(channel);
    await expect(channel.live.finish([say('One.', { files: FILES })])).rejects.toBeInstanceOf(SeyfertError);

    await channel.live.finish([say('That did not work.')]);

    expect(channel.messages.map(({ reply }: Message) => reply)).toEqual([say('That did not work.')]);
  });

  test('is taken away when nothing may be written any more', async () => {
    let mayWrite = true;
    const channel = openChannel({ mayWrite: (): boolean => mayWrite });
    loseNext(channel);
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    channel.latencyMs = 500;
    const finished = channel.live.finish([say('Done.')]);
    await pass(499);
    mayWrite = false;
    await pass(1_000);
    await finished;

    expect(contents(channel)).toEqual([]);
  });

  test('is known by a nonce no other message has', async () => {
    const nonces: (string | undefined)[] = [];
    const live = liveReply({
      failed: (): void => undefined,
      post: (_reply: Reply, _index: number, nonce?: string): Promise<NewPost> => {
        nonces.push(nonce);
        if (nonces.length === 2) return Promise.reject(refusal(500));
        return Promise.resolve({ edit: () => Promise.resolve(), remove: () => Promise.resolve() });
      },
    });
    const replies = [say('One.'), say('Two.'), say('Three.')];
    await expect(live.finish(replies)).rejects.toBeInstanceOf(SeyfertError);
    await live.finish(replies);

    const [one, two, again, three] = nonces;
    expect(again).toBe(two);
    expect(new Set([one, two, three]).size).toBe(3);
    for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{24}$/);
  });
});

describe('finishing', () => {
  test('writes only where something differs, and takes the controls away', async () => {
    const channel = openChannel();
    const whole = longText(3_000);
    channel.live.text(whole);
    await pass(2 * EVERY_MS);
    expect(controlled(channel)).toEqual([false, true]);
    const before = channel.writes.length;

    await channel.live.finish(splitMessage(whole).map((content: string): Reply => say(content)));

    expect(channel.writes.slice(before).map(({ kind, message }: Write) => [kind, message])).toEqual([['edit', 1]]);
    expect(controlled(channel)).toEqual([false, false]);
    expect(contents(channel)).toEqual(splitMessage(whole));
  });

  test('leaves a message alone that already says it', async () => {
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    await channel.live.finish([say(LONG_ENOUGH)]);
    expect(channel.writes).toHaveLength(1);
  });

  test('edits a message that already says it when the final one has buttons', async () => {
    const channel = openChannel({});
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    await channel.live.finish([say(LONG_ENOUGH, { components: STOP })]);
    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['post', 'edit']);
    expect(controlled(channel)).toEqual([true]);
  });

  test('tries to remove every surplus message once, and fails with the first refusal', async () => {
    const channel = openChannel();
    channel.live.text(longText(7_000));
    await pass(5 * EVERY_MS);
    expect(controlled(channel)).toEqual([false, false, false, true]);
    const [first, second] = [refusal(500), refusal(503)];
    // The edit of the first message goes through.
    const refuse = vi.spyOn(channel.refuse, 'shift').mockReturnValueOnce(undefined);
    refuse.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const before = channel.writes.length;

    await expect(channel.live.finish([say('Done.')])).rejects.toBe(first);

    expect(channel.writes.slice(before).map(({ kind, message }: Write) => [kind, message])).toEqual([
      ['edit', 0],
      ['remove', 3],
      ['remove', 2],
      ['remove', 1],
    ]);
    expect(channel.messages.map(({ number }: Message) => number)).toEqual([0, 2, 3]);

    await channel.live.finish([say('Done.')]);
    expect(contents(channel)).toEqual(['Done.']);
  });

  test('can be tried again with another text when it failed, and only then', async () => {
    const channel = openChannel();
    channel.live.text(longText(3_000));
    await pass(3 * EVERY_MS);
    channel.refuse = [refusal(500)];
    await expect(channel.live.finish([say('Done.')])).rejects.toBeInstanceOf(SeyfertError);
    const before = channel.writes.length;

    channel.live.text('Something that is long enough to be shown.');
    channel.live.status('Reading');
    await pass(10_000);
    expect(channel.writes).toHaveLength(before);

    await channel.live.finish([say('That did not work.')]);
    expect(contents(channel)).toEqual(['That did not work.']);
    expect(controlled(channel)).toEqual([false]);

    await channel.live.finish([say('Again.')]);
    await channel.live.discard();
    expect(contents(channel)).toEqual(['That did not work.']);
  });

  test('leaves no buttons and no files of a try that failed', async () => {
    const files = [new AttachmentBuilder().setName('a.txt').setFile('buffer', Buffer.from('a'))];
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    channel.refuse = [];
    const refuse = vi.spyOn(channel.refuse, 'shift').mockReturnValueOnce(undefined).mockReturnValueOnce(undefined);
    refuse.mockReturnValueOnce(refusal(500));
    const final = [say('One.', { components: STOP }), say('Two.', { files }), say('Three.')];
    await expect(channel.live.finish(final)).rejects.toBeInstanceOf(SeyfertError);
    expect(contents(channel)).toEqual(['One.', 'Two.']);

    await channel.live.finish([say('One.'), say('That did not work.')]);
    expect(contents(channel)).toEqual(['One.', 'That did not work.']);
    expect(controlled(channel)).toEqual([false, false]);
    expect(channel.messages.map(({ reply }: Message) => reply.files)).toEqual([undefined, undefined]);
  });

  test('called while it is still at work, waits and writes only if the first call failed', async () => {
    for (const refused of [false, true]) {
      const channel = openChannel();
      channel.latencyMs = 500;
      channel.refuse = refused ? [refusal(500)] : [];
      const first = channel.live.finish([say('One.')]).then(
        (): string => 'done',
        (): string => 'failed',
      );
      const second = channel.live.finish([say('Two.')]);
      await pass(2_000);
      await second;
      expect(await first).toBe(refused ? 'failed' : 'done');
      expect(contents(channel)).toEqual([refused ? 'Two.' : 'One.']);
      expect(channel.writes.map(({ at }: Write) => at)).toEqual(refused ? [0, 500] : [0]);
    }
  });

  test('posts further messages and removes surplus ones', async () => {
    const more = openChannel();
    more.live.text(LONG_ENOUGH);
    await pass(0);
    await more.live.finish([say('One.'), say('Two.', { components: STOP })]);
    expect(contents(more)).toEqual(['One.', 'Two.']);
    expect(controlled(more)).toEqual([false, true]);
    expect(more.indexes).toEqual([0, 1]);

    const fewer = openChannel();
    fewer.live.text(longText(5_000));
    await pass(3 * EVERY_MS);
    await fewer.live.finish([say('One.')]);
    expect(contents(fewer)).toEqual(['One.']);
  });

  test('posts a reply with files as a message of its own, and all in order', async () => {
    const files = [new AttachmentBuilder().setName('a.txt').setFile('buffer', Buffer.from('a'))];
    const channel = openChannel();
    channel.live.text(longText(5_000));
    await pass(3 * EVERY_MS);

    await channel.live.finish([say('One.', { files: [] }), say('Two.', { files }), say('Three.')]);

    expect(contents(channel)).toEqual(['One.', 'Two.', 'Three.']);
    expect(channel.messages.map(({ number }: Message) => number)).toEqual([0, 3, 4]);
    expect(channel.writes.filter(({ content }: Write) => content === 'Two.')).toMatchObject([{ kind: 'post' }]);
  });

  test('posts the text anew when its message is gone, and keeps the order', async () => {
    const channel = openChannel();
    channel.live.text(longText(5_000));
    await pass(3 * EVERY_MS);
    channel.messages.splice(1, 1);

    await channel.live.finish([say('One.'), say('Two.'), say('Three.')]);

    expect(contents(channel)).toEqual(['One.', 'Two.', 'Three.']);
    expect(channel.failures).toEqual([]);
  });

  test('waits for a write that is under way and has the last word', async () => {
    const channel = openChannel();
    channel.latencyMs = 500;
    channel.live.text(LONG_ENOUGH);
    await pass(100);
    const finished = channel.live.finish([say('Done.')]);
    await pass(399);
    expect(channel.writes).toHaveLength(1);
    await pass(501);
    await finished;

    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['post', 'edit']);
    expect(contents(channel)).toEqual(['Done.']);
  });

  test('is the end: whatever is called later writes nothing', async () => {
    const channel = openChannel();
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    await channel.live.finish([say('Done.')]);
    const before = channel.writes.length;

    channel.live.text('Something that is long enough to be shown.');
    channel.live.status('Reading');
    await channel.live.finish([say('Again.')]);
    await channel.live.discard();
    await pass(10_000);

    expect(channel.writes).toHaveLength(before);
    expect(contents(channel)).toEqual(['Done.']);
  });
});

describe('discarding', () => {
  test('takes away all that was shown, also what is being posted', async () => {
    const channel = openChannel();
    channel.live.text(longText(3_000));
    await pass(EVERY_MS - 1);
    channel.latencyMs = 500;
    await pass(1);
    const discarded = channel.live.discard();
    await pass(2_000);
    await discarded;

    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['post', 'post', 'remove', 'remove']);
    expect(channel.messages).toEqual([]);
  });

  test('fails when Discord refuses a removal, and may be tried again', async () => {
    const channel = openChannel();
    channel.live.text(longText(3_000));
    await pass(3 * EVERY_MS);
    const refused = refusal(500);
    channel.refuse = [refused];

    await expect(channel.live.discard()).rejects.toBe(refused);
    expect(channel.messages.map(({ number }: Message) => number)).toEqual([1]);

    await channel.live.discard();
    expect(channel.messages).toEqual([]);
  });

  test('writes nothing when nothing was shown, and minds no message that is gone', async () => {
    const early = openChannel();
    early.live.text(LONG_ENOUGH);
    await early.live.discard();
    await pass(10_000);
    expect(early.writes).toEqual([]);

    const gone = openChannel();
    gone.live.text(LONG_ENOUGH);
    await pass(0);
    gone.messages.pop();
    await gone.live.discard();
    expect(gone.failures).toEqual([]);
  });
});

describe('over a message that stands there before', () => {
  test('the first words are written, once there are enough of them, and what follows is posted below', async () => {
    const channel = openChannel({ controls: STOP, before: 'That failed.' });
    await pass(10_000);
    expect(channel.writes).toEqual([]);

    channel.live.text(longText(3_000));
    await pass(2 * EVERY_MS);

    expect(channel.writes.map(({ kind, message }: Write) => [kind, message])).toEqual([
      ['edit', 0],
      ['post', 1],
    ]);
    expect(contents(channel)).toEqual(splitMessage(longText(3_000)));
    expect(channel.indexes).toEqual([1]);
  });

  test('a status waits as long as for a message of its own', async () => {
    const channel = openChannel({ before: 'That failed.' });
    channel.live.status('Reading');
    await pass(699);
    expect(channel.writes).toEqual([]);
    await pass(1);
    expect(contents(channel)).toEqual(['-# Reading']);
  });

  test('the final text is written also when it says the same, because of the buttons there', async () => {
    const channel = openChannel({ before: 'That failed.' });
    await channel.live.finish([say('That failed.')]);
    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['edit']);
    expect(controlled(channel)).toEqual([false]);
  });

  test('final files come with it as long as nothing was written, and below it afterwards', async () => {
    const files = [new AttachmentBuilder().setName('a.txt').setFile('buffer', Buffer.from('a'))];
    const early = openChannel({ before: 'Thinking' });
    await early.live.finish([say('One.', { files })]);
    expect(early.writes.map(({ kind, message }: Write) => [kind, message])).toEqual([['edit', 0]]);

    const late = openChannel({ before: 'Thinking' });
    late.live.text(LONG_ENOUGH);
    await pass(0);
    await late.live.finish([say('One.', { files })]);
    expect(late.writes.slice(1).map(({ kind, message }: Write) => [kind, message])).toEqual([
      ['post', 1],
      ['remove', 0],
    ]);
  });

  test('final files go with it when another final text comes after all', async () => {
    const files = [new AttachmentBuilder().setName('a.txt').setFile('buffer', Buffer.from('a'))];
    const channel = openChannel({ before: 'Thinking' });
    channel.latencyMs = 100;
    const refused = expect(channel.live.finish([say('One.', { files }), say('Two.')])).rejects.toThrow();
    // The first is written, and the second is refused.
    await pass(100);
    channel.refuse.push(refusal(500));
    await pass(100);
    await refused;

    const finished = channel.live.finish([say('That did not work.')]);
    await pass(1_000);
    await finished;

    expect(channel.messages.map(({ reply }: Message) => [reply.content, reply.files])).toEqual([
      ['That did not work.', undefined],
    ]);
  });

  test('nothing is left of it when there is no answer', async () => {
    const channel = openChannel({ before: 'That failed.' });
    await channel.live.discard();
    expect(channel.messages).toEqual([]);
  });

  test('the answer is posted when somebody deleted it meanwhile', async () => {
    const channel = openChannel({ before: 'That failed.' });
    channel.messages.pop();
    await channel.live.finish([say('Done.')]);
    expect(contents(channel)).toEqual(['Done.']);
    expect(channel.indexes).toEqual([0]);
  });
});

describe('when it may write no more', () => {
  /** Whether it may write, for as many times as it is asked. */
  const answers = (...given: boolean[]): (() => boolean) => {
    const left = [...given];
    return (): boolean => left.shift() ?? false;
  };

  test('nothing more is written in between, all that was shown goes, and the final text does not come either', async () => {
    let may = true;
    const channel = openChannel({ controls: STOP, mayWrite: () => may });
    channel.live.text(longText(3_000));
    await pass(2 * EVERY_MS);
    expect(channel.messages).toHaveLength(2);
    may = false;
    channel.live.text(longText(3_500));
    await pass(EVERY_MS);

    expect(channel.messages).toEqual([]);
    expect(channel.writes.slice(2).map(({ kind }: Write) => kind)).toEqual(['remove', 'remove']);
    may = true;
    await channel.live.finish([say('Done.')]);
    expect(channel.messages).toEqual([]);
  });

  test('a removal that is refused is told, and tried again with the final text, which does not come', async () => {
    let may = true;
    const channel = openChannel({ mayWrite: () => may });
    channel.live.text(LONG_ENOUGH);
    await pass(0);
    may = false;
    channel.refuse = [refusal(500)];
    channel.live.text(`${LONG_ENOUGH} And more.`);
    await pass(EVERY_MS);
    expect(channel.failures).toHaveLength(1);
    expect(channel.messages).toHaveLength(1);

    await channel.live.finish([say('Done.')]);
    expect(channel.messages).toEqual([]);
  });

  test('it is noticed between two of the final messages, and the first of them goes again', async () => {
    // Asked twice for each message that is posted: before and after looking for one that stands there.
    const channel = openChannel({ mayWrite: answers(true, true, false) });
    await channel.live.finish([say('One.'), say('Two.')]);

    expect(channel.writes.map(({ kind, content }: Write) => [kind, content])).toEqual([
      ['post', 'One.'],
      ['remove', ''],
    ]);
  });

  test('it is noticed when the message to write over turns out to be gone', async () => {
    const channel = openChannel({ before: 'That failed.', mayWrite: answers(true, false) });
    channel.messages.pop();
    await channel.live.finish([say('Done.')]);
    expect(channel.writes.map(({ kind }: Write) => kind)).toEqual(['edit']);
  });
});

test('that the first words stand is told once, when Discord has taken them', async () => {
  const begun = vi.fn<() => void>();
  const channel = openChannel({ begun });
  channel.live.status('Reading');
  await pass(700);
  expect(contents(channel)).toEqual(['-# Reading']);
  channel.refuse = [refusal(500)];
  channel.live.text(LONG_ENOUGH);
  await pass(EVERY_MS);
  expect(begun).not.toHaveBeenCalled();

  await pass(EVERY_MS);
  expect(contents(channel)).toEqual([LONG_ENOUGH]);
  expect(begun).toHaveBeenCalledOnce();
  channel.live.text(`${LONG_ENOUGH} And more.`);
  await pass(EVERY_MS);
  expect(begun).toHaveBeenCalledOnce();
});
