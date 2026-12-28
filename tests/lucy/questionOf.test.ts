import type { Message } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IncomingFile } from '../../src/files';
import { questionOf } from '../../src/lucy';
import { ALICE, BOB, BOT, OWNER, type PostOptions, setup, type TestWorld } from '../fakeDiscord';

let world: TestWorld;
beforeEach(async () => {
  world = await setup();
});
afterEach(async () => {
  await world.close();
});

/** Writes a message, and gives it as the bot reads it. */
const written = async (content: string, options: PostOptions = {}): Promise<Message> => {
  const id = await world.post(content, options);
  return world.client.messages.fetch(id, world.general.id, true);
};
const textFile = (name: string) => world.file({ name, data: name, contentType: 'text/plain' });
const voice = (name: string) => world.file({ name, data: 'OggS', contentType: 'audio/ogg', seconds: 2 });
const names = (files: readonly IncomingFile[] = []): string[] => files.map(({ name }) => name);

describe('what messages ask', () => {
  test('is the text of a single one without the bot\'s mention, and nothing more', async () => {
    expect(questionOf([await written('what is up?', { mention: true })], BOT)).toEqual({
      askedBefore: [],
      question: 'what is up?',
      spoken: undefined,
      files: [],
      replyToId: undefined,
      repliedFiles: [],
      mentioned: [],
    });
  });

  test('is the texts of several line by line, without an empty line for one that has none', async () => {
    const messages = [await written('one'), await written('', { attachments: [textFile('a.txt')] }), await written('two')];

    const { askedBefore, question, spoken, files } = questionOf(messages, BOT);

    // The last one is named by itself: it is what is answered.
    expect(askedBefore).toEqual(messages.slice(0, -1).map(({ id }) => id));
    expect(question).toBe('one\ntwo');
    expect(spoken).toBeUndefined();
    expect(names(files)).toEqual(['a.txt']);
  });

  test('has what was spoken in its place among what was typed, and not among the files', async () => {
    const messages = [
      await written('one'),
      await written('', { attachments: [voice('first.ogg')] }),
      await written('two', { attachments: [textFile('a.txt')] }),
      await written('', { attachments: [voice('second.ogg')] }),
    ];

    const { question, spoken = [], files } = questionOf(messages, BOT);

    expect(spoken.map((part) => (typeof part === 'string' ? part : part.name))).toEqual([
      'one',
      'first.ogg',
      'two',
      'second.ogg',
    ]);
    expect(question).toBe('one\ntwo');
    expect(names(files)).toEqual(['a.txt']);
  });

  test('is about the message replied to last, with the files of each that is replied to, once', async () => {
    const his = await world.post('mine', { author: BOB, attachments: [textFile('bob.txt')] });
    const hers = await world.post('mine too', { author: OWNER, attachments: [textFile('owner.txt'), voice('owner.ogg')] });
    const messages = [
      await written('look', { replyTo: his }),
      await written('and there', { replyTo: hers }),
      await written('I mean there', { replyTo: hers }),
      await written('well?'),
    ];

    const { replyToId, repliedFiles, files } = questionOf(messages, BOT);

    expect(replyToId).toBe(hers);
    expect(names(repliedFiles)).toEqual(['bob.txt', 'owner.txt', 'owner.ogg']);
    expect(files).toEqual([]);
  });

  test('names each person they mention once, and never the bot', async () => {
    // Whoever is replied to is mentioned.
    const his = await world.post('mine', { author: BOB });
    const own = await world.post('hers', { author: ALICE });
    const messages = [
      await written('look', { replyTo: his, mention: true }),
      await written('again', { replyTo: his }),
      await written('and there', { replyTo: own }),
    ];

    expect(questionOf(messages, BOT).mentioned?.map(({ id }) => id)).toEqual([BOB.id, ALICE.id]);
  });
});
