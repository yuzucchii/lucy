import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Refusal } from '../src/refusal';
import { type Remembered, remembered } from '../src/remembered';

const FRESH = 10;
const STALE = 100;

/** Ends a load that is running. */
interface Load {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

describe('a remembered value', () => {
  let time: number;
  /** The loads that were started, for the test to end. */
  let loads: Load[];
  let value: Remembered<string>;

  beforeEach(() => {
    time = 1_000;
    loads = [];
    value = remembered(
      (): Promise<string> => {
        return new Promise<string>((resolve: Load['resolve'], reject: Load['reject']): void => {
          loads.push({ resolve, reject });
        });
      },
      { freshMs: FRESH, staleMs: STALE, now: (): number => time },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Loads the first value. */
  const start = async (text: string): Promise<void> => {
    const got = value.get();
    loads.at(-1)?.resolve(text);
    expect(await got).toBe(text);
  };
  /** Lets everything that follows from an ended load happen. */
  const settle = (): Promise<void> => new Promise<void>((resolve: () => void): void => void setImmediate(resolve));

  test('is not loaded before somebody asks', () => {
    expect(loads).toHaveLength(0);
  });

  test('is loaded once for callers at the same time', async () => {
    const both = Promise.all([value.get(), value.get()]);
    loads[0]?.resolve('one');

    expect(await both).toEqual(['one', 'one']);
    expect(loads).toHaveLength(1);
  });

  test('is given without a load while it is fresh', async () => {
    await start('one');
    time += FRESH - 1;

    expect(await value.get()).toBe('one');
    expect(loads).toHaveLength(1);
  });

  test('is given at once when it is stale, and loaded anew once in the background', async () => {
    await start('one');
    time += FRESH;

    expect(await Promise.all([value.get(), value.get()])).toEqual(['one', 'one']);
    expect(loads).toHaveLength(2);
    loads[1]?.resolve('two');
    await settle();

    expect(await value.get()).toBe('two');
    expect(loads).toHaveLength(2);
  });

  test('is waited for when it is too old', async () => {
    await start('one');
    time += STALE;

    const got = value.get();
    loads[1]?.resolve('two');

    expect(await got).toBe('two');
  });

  test('is loaded anew when the clock was set back, since its age is not known', async () => {
    await start('one');
    time -= 1;

    const got = value.get();
    loads[1]?.resolve('two');

    expect(await got).toBe('two');
  });

  test('gives everybody who waits the error of a failed load, and the next caller tries again', async () => {
    const waiting = Promise.allSettled([value.get(), value.get()]);
    const error = new Error('down');
    loads[0]?.reject(error);

    expect(await waiting).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ]);
    await start('one');
    expect(loads).toHaveLength(2);
  });

  test('tries again after a load that throws before it gives a promise', async () => {
    let calls = 0;
    const throwing = remembered(
      (): Promise<string> => {
        calls++;
        if (calls === 1) throw new Error('at once');
        return Promise.resolve('one');
      },
      { freshMs: FRESH, staleMs: STALE },
    );

    await expect(throwing.get()).rejects.toThrow('at once');
    expect(await throwing.get()).toBe('one');
  });

  test('stays when a load in the background fails, until it is too old', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    value.warm(onFailure);
    loads[0]?.resolve('one');
    await settle();
    const error = new Refusal('It is down.');

    time += FRESH;
    expect(await Promise.all([value.get(), value.get()])).toEqual(['one', 'one']);
    loads[1]?.reject(error);
    await settle();
    expect(onFailure.mock.calls).toEqual([['It is down.']]);

    // The failure made the old value no younger, and the next caller tries again.
    time += STALE - FRESH - 1;
    expect(await value.get()).toBe('one');
    expect(loads).toHaveLength(3);
    loads[2]?.reject(error);
    await settle();
    time += 1;
    const got = value.get();
    loads[3]?.reject(error);
    await expect(got).rejects.toBe(error);
    expect(onFailure).toHaveBeenCalledTimes(2);
  });

  test('has a failure in the background logged when nobody asked to be told', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation((): void => {});
    await start('one');
    time += FRESH;
    await value.get();
    loads[1]?.reject(new Refusal('It is down.', { cause: new Error('Bearer remote-token-1') }));
    await settle();

    expect(logged.mock.calls).toEqual([['Could not load a remembered value anew: It is down.']]);
  });

  test('has a failure told in one line, without the cause and without the words of an unforeseen error', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    value.warm(onFailure);
    loads[0]?.reject(new Refusal('It is down:\n\n  try later.\n', { cause: new Error('Bearer remote-token-1') }));
    await settle();
    value.warm(onFailure);
    loads[1]?.reject(new Error('ENOENT: /private/place, Bearer remote-token-1'));
    await settle();

    expect(onFailure.mock.calls).toEqual([['It is down: try later.'], ['An unexpected error.']]);
  });

  test('tells only the last of those who warmed it, also of a load that was running before', async () => {
    const [first, second] = [vi.fn<(line: string) => void>(), vi.fn<(line: string) => void>()];
    value.warm(first);
    value.warm(second);
    loads[0]?.reject(new Refusal('It is down.'));
    await settle();
    await expect(Promise.all([value.get(), loads[1]?.reject(new Error('down'))])).rejects.toThrow('down');
    value.warm(second);
    loads[2]?.reject(new Refusal('It is still down.'));
    await settle();

    expect(first).not.toHaveBeenCalled();
    expect(second.mock.calls).toEqual([['It is down.'], ['It is still down.']]);
  });

  test('can be come by in another way, and is then as fresh as a loaded one', async () => {
    value.ask()('put');
    time += FRESH - 1;

    expect(await value.get()).toBe('put');
    expect(loads).toHaveLength(0);
  });

  test('is not replaced by a load that began before it was asked for', async () => {
    const waiting = value.get();
    value.ask()('newer');
    loads[0]?.resolve('older');

    expect(await waiting).toBe('older');
    expect(await value.get()).toBe('newer');
  });

  test('is not replaced by the late answer to an earlier question, whatever the clock says', async () => {
    const early = value.ask();
    const late = value.ask();
    late('newer');
    time -= FRESH / 2;
    early('older');
    time += FRESH / 2;
    expect(await value.get()).toBe('newer');

    // A load is a question as well.
    const before = value.ask();
    time += STALE;
    const got = value.get();
    loads[0]?.resolve('loaded');
    expect(await got).toBe('loaded');
    before('older');
    expect(await value.get()).toBe('loaded');
    expect(loads).toHaveLength(1);
  });

  test('is replaced by the answer to a later question, also while an even later one is open', async () => {
    const [first, second] = [value.ask(), value.ask()];
    value.ask();
    first('one');
    expect(await value.get()).toBe('one');
    second('two');
    expect(await value.get()).toBe('two');
  });

  test('is given but not remembered when it is not worth keeping, and makes the one before out of date', async () => {
    let next = '';
    const picky = remembered((): Promise<string> => Promise.resolve(next), {
      freshMs: FRESH,
      staleMs: STALE,
      now: (): number => time,
      worthKeeping: (text: string): boolean => text !== '',
    });
    expect(await picky.get()).toBe('');
    next = 'one';
    expect(await picky.get()).toBe('one');

    const early = picky.ask();
    picky.ask()('');
    early('older');
    next = 'two';
    expect(await picky.get()).toBe('two');
  });

  test('can be warmed, which loads it once and only when it is not fresh', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    value.warm(onFailure);
    value.warm(onFailure);
    const got = value.get();
    expect(loads).toHaveLength(1);
    loads[0]?.resolve('one');
    expect(await got).toBe('one');

    value.warm(onFailure);
    expect(loads).toHaveLength(1);
    time += FRESH;
    value.warm(onFailure);
    expect(loads).toHaveLength(2);
    expect(onFailure).not.toHaveBeenCalled();
  });

  test('tells whoever warms it of a failure once, also when somebody already waits for that load', async () => {
    const onFailure = vi.fn<(line: string) => void>();
    const got = value.get();
    value.warm(onFailure);
    value.warm(onFailure);
    const error = new Refusal('It is down.');
    loads[0]?.reject(error);

    await expect(got).rejects.toBe(error);
    await settle();
    expect(onFailure.mock.calls).toEqual([['It is down.']]);
  });
});
