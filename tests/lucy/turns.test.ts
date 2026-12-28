import { describe, expect, test } from 'vitest';
import { Turns } from '../../src/lucy';

/** What one turn dealt with, and what ends it. */
interface Dealt {
  items: readonly string[];
  end: () => void;
  fail: (error: unknown) => void;
}

/** Turns whose work ends when the test says so. */
function world(): {
  turns: Turns<string>;
  dealt: Dealt[];
  take: (item: string, options?: { who?: string; alone?: boolean }) => Promise<void>;
  items: () => (readonly string[])[];
  settle: () => Promise<void>;
} {
  const turns = new Turns<string>();
  const dealt: Dealt[] = [];
  const deal = (items: readonly string[]): Promise<void> => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    dealt.push({ items, end: resolve, fail: reject });
    return promise;
  };
  return {
    turns,
    dealt,
    take: (item, { who = 'alice', alone = false } = {}) => turns.take({ who, item, alone, deal }),
    items: () => dealt.map(({ items }) => items),
    settle: () => new Promise<void>((done) => void setImmediate(done)),
  };
}

describe('turns', () => {
  test('begin at once for whoever has nothing under way, also for ten at the same time', () => {
    const { take, items } = world();
    const names = Array.from({ length: 10 }, (_: unknown, i: number): string => `person ${i}`);

    for (const who of names) void take(`from ${who}`, { who });

    expect(items()).toEqual(names.map((who) => [`from ${who}`]));
  });

  test('come one after the other for the same person, and all that waits shares the next one in order', async () => {
    const { take, items, dealt, settle } = world();
    void take('one');
    void take('two');
    void take('three');
    await settle();
    expect(items()).toEqual([['one']]);

    dealt[0]?.end();
    await settle();
    expect(items()).toEqual([['one'], ['two', 'three']]);

    // What comes now waits for these two.
    void take('four');
    await settle();
    expect(dealt).toHaveLength(2);
    dealt[1]?.end();
    await settle();
    expect(items().at(-1)).toEqual(['four']);
  });

  test('are over for whoever waits only when what they came with is dealt with', async () => {
    const { take, dealt, settle } = world();
    const over: string[] = [];
    void take('one').then(() => over.push('one'));
    void take('two').then(() => over.push('two'));
    void take('three').then(() => over.push('three'));

    dealt[0]?.end();
    await settle();
    expect(over).toEqual(['one']);
    dealt[1]?.end();
    await settle();
    expect(over).toEqual(['one', 'two', 'three']);
  });

  test('of what is to be alone are its own, in the order it came', async () => {
    const { take, items, dealt, settle } = world();
    for (const item of ['one', 'two', 'three']) void take(item, { alone: true });
    for (const index of [0, 1, 2]) {
      await settle();
      expect(items()).toHaveLength(index + 1);
      dealt[index]?.end();
    }

    expect(items()).toEqual([['one'], ['two'], ['three']]);
  });

  test('are shared by all else that waits, whatever stands alone between it', async () => {
    const { take, items, dealt, settle } = world();
    void take('first');
    void take('a');
    void take('alone', { alone: true });
    void take('b');
    for (const index of [0, 1, 2]) {
      dealt[index]?.end();
      await settle();
    }

    expect(items()).toEqual([['first'], ['a', 'b'], ['alone']]);
  });

  test('that fail are told to all who came with them, and hold up nothing', async () => {
    const { take, items, dealt, settle } = world();
    const failure = new Error('Discord is down.');
    const first = take('one');
    const [second, third] = [take('two'), take('three')];
    const fourth = (async (): Promise<void> => {
      await settle();
      return take('four');
    })();

    dealt[0]?.fail(failure);
    await expect(first).rejects.toBe(failure);
    await settle();
    dealt[1]?.fail(failure);
    await expect(second).rejects.toBe(failure);
    await expect(third).rejects.toBe(failure);
    await settle();
    dealt[2]?.end();
    await fourth;

    expect(items()).toEqual([['one'], ['two', 'three'], ['four']]);
  });

  test('are taken from the start of the first to the end of the last, and leave nothing behind', async () => {
    const { turns, take, dealt, settle } = world();
    expect(turns.isTaken('alice')).toBe(false);
    void take('one');
    void take('two');
    expect(turns.isTaken('alice')).toBe(true);
    expect(turns.isTaken('bob')).toBe(false);

    dealt[0]?.end();
    await settle();
    expect(turns.isTaken('alice')).toBe(true);
    dealt[1]?.end();
    await settle();
    expect(turns.isTaken('alice')).toBe(false);

    // Somebody who comes back does not wait.
    void take('three');
    expect(dealt.at(-1)?.items).toEqual(['three']);
  });

  test('begin before anything else happens once the one before is over, so that nobody misses that there is more', async () => {
    const { take, items, dealt } = world();
    void take('one');
    void take('two');
    const next = new Promise<void>((done) => void setImmediate(done));
    dealt[0]?.end();

    await next;

    expect(items()).toHaveLength(2);
  });
});
