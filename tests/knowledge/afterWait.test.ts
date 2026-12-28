import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TEXT_FIELD, TITLE_FIELD } from '../../src/discord/noteForm';
import { versionOf } from '../../src/knowledge/noteDraft';
import { ALICE, BOB, OWNER, setup, type TestWorld } from '../fakeDiscord';

/** What someone gets of the bot: whether a form was opened, and what they were told. */
interface Got {
  readonly modal?: unknown;
  readonly messages: readonly unknown[];
  readonly followups: readonly unknown[];
  readonly edits: readonly unknown[];
  readonly content?: string;
}

let world: TestWorld;

beforeEach(async () => {
  world = await setup({
    allowed: [
      [ALICE, 'member'],
      [BOB, 'admin'],
    ],
  });
  await world.services.knowledge.save({ id: OWNER.id, roleIds: [] }, world.guild.id, {
    title: 'Parking',
    text: 'Behind the house.',
  });
});
afterEach(async () => {
  await world.close();
});

/** Takes all away from Bob. */
const shutOut = (): Promise<unknown> => world.services.access.remove(OWNER.id, { kind: 'user', id: BOB.id });
/** Leaves Bob what a member may. */
const demote = (): Promise<unknown> =>
  world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member' });

/** Has something happen while the notes are read the next time, or are found to be full. */
const during = (wait: 'list' | 'find' | 'get' | 'suggest' | 'requireRoom', happens: () => Promise<unknown>): void => {
  const { knowledge } = world.services;
  switch (wait) {
    case 'list': {
      const list = knowledge.list.bind(knowledge);
      vi.spyOn(knowledge, 'list').mockImplementationOnce(async (...args) => {
        await happens();
        return list(...args);
      });
      return;
    }
    case 'find': {
      const find = knowledge.find.bind(knowledge);
      vi.spyOn(knowledge, 'find').mockImplementationOnce(async (...args) => {
        await happens();
        return find(...args);
      });
      return;
    }
    case 'get': {
      const get = knowledge.get.bind(knowledge);
      vi.spyOn(knowledge, 'get').mockImplementationOnce(async (...args) => {
        await happens();
        return get(...args);
      });
      return;
    }
    case 'suggest': {
      const suggest = knowledge.suggest.bind(knowledge);
      vi.spyOn(knowledge, 'suggest').mockImplementationOnce(async (...args) => {
        await happens();
        return suggest(...args);
      });
      return;
    }
    case 'requireRoom': {
      const requireRoom = knowledge.requireRoom.bind(knowledge);
      vi.spyOn(knowledge, 'requireRoom').mockImplementationOnce(async (...args) => {
        await happens();
        return requireRoom(...args);
      });
    }
  }
};

/** Holds that nothing at all came back. */
const expectNothing = ({ modal, messages, followups, edits }: Got): void => {
  expect({ modal, messages, followups, edits }).toEqual({ modal: undefined, messages: [], followups: [], edits: [] });
};
/** Holds that there is no form, and that they were told what they lack. */
const expectRefusal = ({ modal, content }: Got): void => {
  expect(modal).toBeUndefined();
  expect(content).toContain('takes the permission "Knowledge"');
};

describe('who may no longer use the bot once the notes are read', () => {
  test('gets neither the list, nor a note, nor that there is none', async () => {
    during('list', shutOut);
    expectNothing(await world.as(BOB).run('know list'));

    for (const title of ['Parking', 'Sauna']) {
      await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin' });
      during('find', shutOut);
      expectNothing(await world.as(BOB).run('know show', { title }));
    }
  });

  test('gets no titles while typing', async () => {
    during('suggest', shutOut);

    expect(await world.as(BOB).complete('know show', 'title', '')).toEqual([]);
  });

  test('gets no note from the menu under the list', async () => {
    await world.as(BOB).run('know list');
    during('get', shutOut);

    expectNothing(await world.as(BOB).choose('Read a note', '1'));
  });

  test('is not told why a message cannot be saved', async () => {
    const id = await world.post('Parking is in front.');
    during('requireRoom', shutOut);

    expectNothing(await world.as(BOB).use('Save as note', id));
  });
});

describe('who may no longer change notes once they are read', () => {
  test('gets no form from /know add, and is told why', async () => {
    during('requireRoom', demote);
    expectRefusal(await world.as(BOB).run('know add'));
  });

  test('gets no form from /know edit, and is told why', async () => {
    during('find', demote);
    expectRefusal(await world.as(BOB).run('know edit', { title: 'Parking' }));
  });

  test('is not asked by /know remove, and is told why', async () => {
    during('find', demote);
    const result = await world.as(BOB).run('know remove', { title: 'Parking' });

    expectRefusal(result);
    expect(world.as(BOB).sees().at(-1)?.buttons).toEqual([]);
  });

  test('gets no form from Save as note, and is told why', async () => {
    const id = await world.post('Parking is in front.');
    during('requireRoom', demote);
    expectRefusal(await world.as(BOB).use('Save as note', id));
  });
});

describe('a button under a question', () => {
  test('tells who may no longer use the bot neither what came of it nor that it failed', async () => {
    const { knowledge } = world.services;
    vi.spyOn(world.client.logger, 'error').mockReturnValue();
    await world.as(BOB).run('know remove', { title: 'Parking' });
    const before = world.as(BOB).sees();

    vi.spyOn(knowledge, 'remove').mockImplementationOnce(async () => {
      await shutOut();
      throw new Error('disk full');
    });
    expectNothing(await world.as(BOB).press('Remove'));
    expect(world.as(BOB).sees()).toEqual(before);

    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin' });
    const remove = knowledge.remove.bind(knowledge);
    vi.spyOn(knowledge, 'remove').mockImplementationOnce(async (...args) => {
      const outcome = await remove(...args);
      await shutOut();
      return outcome;
    });
    expectNothing(await world.as(BOB).press('Remove'));
    expect(world.as(BOB).sees()).toEqual(before);
    expect(await knowledge.list(world.guild.id)).toEqual([]);
  });
});

test('a note stays when the permission is lost while the database is busy', async () => {
  const { knowledge } = world.services;
  const [note] = await knowledge.list(world.guild.id);
  // The note is looked up after the first check, and before the database is asked.
  during('get', demote);

  await expect(knowledge.remove({ id: BOB.id, roleIds: [] }, world.guild.id, versionOf(note))).rejects.toThrow('"Knowledge"');
  expect(await knowledge.list(world.guild.id)).toEqual([note]);
});

test('a channel counts as closed when it cannot be found out who can read it', async () => {
  vi.spyOn(world.client.logger, 'warn').mockReturnValue();
  const id = await world.post('Parking is in front.');
  const opened = await world.as(BOB).use('Save as note', id);
  expect(opened.modal).toBeDefined();
  vi.spyOn(world.services.store, 'channelsIn').mockRejectedValueOnce(new Error('disk full'));

  await world.as(BOB).send('note:message', { [TITLE_FIELD]: 'Car park', [TEXT_FIELD]: 'In front.' });

  expect(world.as(BOB).sees().at(-1)?.buttons.map(({ label }) => label)).toEqual(['Save anyway', 'Cancel']);
  expect(await world.services.knowledge.find(world.guild.id, 'Car park')).toBeUndefined();
});
