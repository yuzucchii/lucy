import { beforeEach, describe, expect, test } from 'vitest';
import { RunningAnswers } from '../src/running';

const [ALICE, BOB, OWNER] = ['1', '2', '3'];

/** Lets everything run that can. */
const settle = (): Promise<void> => new Promise<void>((done: () => void): void => void setImmediate(done));

describe('the answers that are being written', () => {
  let running: RunningAnswers;
  beforeEach(() => {
    running = new RunningAnswers({ isOwner: (userId: string): boolean => userId === OWNER });
  });

  test('are stopped by the person they are for', () => {
    const { id, signal } = running.begin(ALICE);
    expect(signal.aborted).toBe(false);

    expect(running.stop(id, ALICE)).toBe('stopped');

    expect(signal.aborted).toBe(true);
  });

  test('are stopped by the owner, whoever they are for', () => {
    const { id, signal } = running.begin(ALICE);

    expect(running.stop(id, OWNER)).toBe('stopped');

    expect(signal.aborted).toBe(true);
  });

  test('are stopped by nobody else', () => {
    const { id, signal } = running.begin(ALICE);
    const owners = running.begin(OWNER);

    expect(running.stop(id, BOB)).toBe('not-yours');
    expect(running.stop(owners.id, ALICE)).toBe('not-yours');

    expect([signal.aborted, owners.signal.aborted]).toEqual([false, false]);
  });

  test('are stopped one by one, also when one person waits for two', () => {
    const [first, second] = [running.begin(ALICE), running.begin(ALICE)];
    expect(first.id).not.toBe(second.id);

    running.stop(second.id, ALICE);

    expect([first.signal.aborted, second.signal.aborted]).toEqual([false, true]);
  });

  test('are gone once they are finished, for the owner too, and for whoever they were not for', () => {
    const { id, signal, end } = running.begin(ALICE);
    end();
    end();

    for (const userId of [ALICE, BOB, OWNER]) expect(running.stop(id, userId)).toBe('gone');

    expect(signal.aborted).toBe(false);
  });

  test('are only those that were begun: any other id names none', () => {
    running.begin(ALICE);

    for (const id of ['', 'x', '__proto__', 'constructor']) expect(running.stop(id, OWNER)).toBe('gone');
  });

  test('say they are stopped for as long as they have not ended', () => {
    const { id, end } = running.begin(ALICE);
    running.stop(id, ALICE);

    expect(running.stop(id, ALICE)).toBe('stopped');
    end();
    expect(running.stop(id, ALICE)).toBe('gone');
  });

  test('are all stopped when the bot ends, but not those that are finished', async () => {
    const [first, second, finished] = [running.begin(ALICE), running.begin(BOB), running.begin(BOB)];
    finished.end();

    const stopped = running.stopAll();

    expect([first, second, finished].map(({ signal }) => signal.aborted)).toEqual([true, true, false]);
    first.end();
    second.end();
    await stopped;
  });

  test('are over, when the bot ends, once each has said so', async () => {
    const [first, second] = [running.begin(ALICE), running.begin(BOB)];
    let over = false;
    const stopped = running.stopAll().then((): void => {
      over = true;
    });

    first.end();
    first.end();
    await settle();
    expect(over).toBe(false);

    second.end();
    await stopped;
    expect(over).toBe(true);
    await running.stopAll();
  });

  test('are stopped from the start when they are begun while the bot ends, and are waited for as well', async () => {
    const first = running.begin(ALICE);
    let over = false;
    const stopped = running.stopAll().then((): void => {
      over = true;
    });

    first.end();
    const next = running.begin(BOB);
    expect(next.signal.aborted).toBe(true);
    await settle();
    await settle();
    expect(over).toBe(false);

    next.end();
    await stopped;
    expect(running.begin(ALICE).signal.aborted).toBe(true);
  });
});
