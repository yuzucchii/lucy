import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DiscoveredTool } from '../../src/malachite/client';
import { BOB, setup, type TestWorld } from '../fakeDiscord';
import { ask, given, textOf } from './asking';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

/** What Discord answers when something is wrong with it. */
const DOWN = { status: 500, code: 0, message: 'Internal Server Error' };
const BROKEN = new Error('It is broken.');

/** A part that an answer can do without. */
interface HelpingPart {
  /** What it is, for the title of the test. */
  what: string;
  /** Breaks it. */
  break: (world: TestWorld) => void | Promise<void>;
  /** Some of the line in the log. */
  log: string;
  /** What the model is told about it, where that matters. */
  note?: string;
}

const PARTS: readonly HelpingPart[] = [
  {
    what: 'the history of the channel',
    break: ({ bot }) => void bot.rest.fail(Routes.fetchMessages, DOWN),
    log: 'the history of channel',
    note: 'Not all of the history of this channel could be read, so messages may be missing.',
  },
  {
    what: 'the messages it replies to',
    break: ({ bot }) => void bot.rest.fail(Routes.fetchMessage, DOWN),
    log: 'the messages a question replies to',
    note: 'Not all of the messages that this question replies to could be read.',
  },
  {
    what: 'the files sent with it',
    break: ({ services }) => void vi.spyOn(services.files, 'read').mockRejectedValue(BROKEN),
    log: 'the files sent with a question',
    note: 'The question came with files, but they could not be read.',
  },
  {
    what: 'the server notes',
    break: ({ services }) => void vi.spyOn(services.knowledge, 'forPrompt').mockRejectedValue(BROKEN),
    log: 'what the bot was told about the server',
    note: 'What you were told about this server could not be read.',
  },
  {
    what: 'the notes about people',
    break: ({ services }) => void vi.spyOn(services.profiles, 'read').mockRejectedValue(BROKEN),
    log: 'what is noted about people',
    note: 'What is noted about people could not be read.',
  },
  {
    what: 'the personality',
    break: ({ services }) => void vi.spyOn(services.soul, 'personality').mockRejectedValue(BROKEN),
    log: 'the personality',
  },
  {
    what: 'the guides to the tools',
    break: ({ services }) =>
      void Object.defineProperty(services, 'skills', {
        get: () => {
          throw BROKEN;
        },
      }),
    log: 'the guides to the tools',
  },
  {
    what: 'the time zone',
    break: ({ services }) => void vi.spyOn(services.people, 'timeZoneOf').mockRejectedValue(BROKEN),
    log: 'the time zone',
    note: "The asker's time zone could not be read: Europe/Berlin stands in for it.",
  },
  {
    what: 'the search',
    break: ({ services }) => void vi.spyOn(services.search, 'search').mockRejectedValue(BROKEN),
    log: 'the messages that match a question',
    note: 'The search over the messages of this server failed, so what it would have found is missing.',
  },
  {
    what: 'the latest messages',
    break: ({ services }) => void vi.spyOn(services.store, 'recent').mockRejectedValue(BROKEN),
    log: 'the latest messages of channel',
    note: 'The latest messages of this channel could not be read.',
  },
  {
    what: 'who may read what',
    break: ({ services }) => void vi.spyOn(services.store, 'channelsIn').mockRejectedValue(BROKEN),
    log: 'who may read which channel',
    note: 'It could not be checked which messages the person asking may read, so you are given none.',
  },
  {
    what: 'the channel itself, which is not recorded yet,',
    break: async ({ client, services, general }) => {
      await services.store.deleteChannel(general.id);
      vi.spyOn(client.channels, 'fetch').mockRejectedValue(BROKEN);
    },
    log: 'what channel',
    note: 'This channel is not known yet, so its messages may be missing.',
  },
  {
    what: 'who is in a private thread',
    break: ({ bot }) => void bot.rest.fail(Routes.fetchThreadMember, DOWN),
    log: 'who is in thread',
  },
  {
    what: 'the names of the channels',
    break: ({ client, services }) => {
      const { channels } = client.cache;
      if (!channels) throw new Error('The bot remembers no channels.');
      const raw = channels.raw.bind(channels);
      // Who may read what is looked up in the same place, before the latest messages are read.
      const recent = vi.spyOn(services.store, 'recent');
      vi.spyOn(channels, 'raw').mockImplementation((id) => {
        if (recent.mock.calls.length) throw BROKEN;
        return raw(id);
      });
    },
    log: 'the names of the channels',
  },
  {
    what: 'the tools of Malachite',
    break: ({ services }) => void vi.spyOn(services.gate, 'tools').mockRejectedValue(BROKEN),
    log: 'Could not load tools of Malachite',
    note: 'Some of the tools of Malachite could not be loaded.',
  },
];

let world: TestWorld;
/** What the question replies to. */
let replyToId: string;

beforeEach(async () => {
  world = await setup({ allowed: [[BOB, 'admin']], timeZone: 'Europe/Berlin' });
  const tool = (name: string): DiscoveredTool => ({ name, description: '', inputSchema: { type: 'object' } });
  vi.spyOn(world.services.gate, 'isSetUp').mockReturnValue(true);
  vi.spyOn(world.services.gate, 'commandLineTool').mockResolvedValue(tool('mlc'));
  vi.spyOn(world.services.gate, 'tools').mockResolvedValue([tool('list_channels')]);
  vi.spyOn(world.services.files, 'read').mockResolvedValue({ pictures: [], texts: [], notes: [] });
  world.model.state.answer = 'It is on the fridge.';
  replyToId = await world.post('where do I find the password?', { author: BOB });
  await world.post('a secret password', { author: BOB, channelId: world.privateThread.id });
});
afterEach(async () => {
  await world.close();
});

/** Asks a question that is answered from every part there is. */
async function askWithAll(): Promise<string> {
  const files = [{ name: 'a.txt', url: 'https://example.com/a.txt', size: 3 }];
  return textOf(await ask(world, 'what is the wifi password?', { replyToId, files }, BOB));
}

describe('a question is answered', () => {
  test('without a word in the log or a note when nothing fails', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();

    expect(await askWithAll()).toBe('It is on the fridge.');

    expect(logged).not.toHaveBeenCalled();
    expect(given().notes).toEqual([]);
  });

  test.each(PARTS)('also when $what cannot be read, which the log has', async ({ break: breakIt, log, note }) => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    await breakIt(world);

    expect(await askWithAll()).toBe('It is on the fridge.');

    expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(log), expect.anything());
    expect(given().notes).toEqual(note === undefined ? [] : [note]);
  });

  test('from all that is left: what one part would have brought is all that is missing', async () => {
    vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.knowledge, 'forPrompt').mockRejectedValue(BROKEN);
    vi.spyOn(world.services.people, 'timeZoneOf').mockRejectedValue(BROKEN);

    await askWithAll();

    const { searchHits, replyChain, guides, personality, timeZone, abilities } = given();
    expect(searchHits.map(({ content }) => content)).toContain('The wifi password for the office is *correct-horse*');
    expect(replyChain).toHaveLength(1);
    expect(guides).toContain('mlc');
    expect(personality).toBeTruthy();
    expect(timeZone).toBe('Europe/Berlin');
    expect(abilities).toBe('admin-tools');
    expect(world.malachiteTools()).toEqual(['mlc', 'list_channels']);
  });

  test('with the tools of Malachite that can be reached when others cannot', async () => {
    vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.gate, 'commandLineTool').mockRejectedValue(BROKEN);

    await askWithAll();

    expect(world.malachiteTools()).toEqual(['list_channels']);
    expect(given().abilities).toBe('admin-tools');
  });

  test('while Discord does not say who is in a private thread, which is left out', async () => {
    world.bot.rest.fail(Routes.fetchThreadMember, DOWN);
    vi.spyOn(world.client.logger, 'error').mockReturnValue();

    await askWithAll();

    const texts = given().searchHits.map(({ content }) => content);
    expect(texts).toContain('The wifi password for the office is *correct-horse*');
    expect(texts).not.toContain('a secret password');
  });
});
