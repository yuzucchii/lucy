import { describe, expect, test } from 'vitest';
import { type Timing, Timings } from '../src/timings';

const took = (totalMs: number, firstTextMs?: number): Timing => ({ totalMs, contextMs: 5, firstTextMs, toolCalls: 0 });

/** What is remembered of some answers. */
function summed(...answers: Timing[]): ReturnType<Timings['summary']> {
  const timings = new Timings();
  for (const answer of answers) timings.add(answer);
  return timings.summary();
}

describe('the times of the latest answers', () => {
  test('are none before the first answer', () => {
    expect(summed()).toEqual({ count: 0 });
  });

  test('are summed up by the answer in the middle and the slowest, in whatever order they came', () => {
    expect(summed(took(900, 90), took(100, 10), took(5000, 40))).toEqual({
      count: 3,
      medianTotalMs: 900,
      slowestTotalMs: 5000,
      medianFirstTextMs: 40,
    });
  });

  test('have a middle between the two in the middle when their number is even', () => {
    expect(summed(took(100), took(400), took(200), took(1000))).toMatchObject({ count: 4, medianTotalMs: 300 });
  });

  test('count an answer that came in one piece, but not for the time to the first words', () => {
    expect(summed(took(100), took(200))).toEqual({ count: 2, medianTotalMs: 150, slowestTotalMs: 200 });
    expect(summed(took(100), took(200, 30), took(300)).medianFirstTextMs).toBe(30);
  });

  test('are kept for the last 200 answers', () => {
    const timings = new Timings();
    timings.add(took(1_000_000));
    for (let i = 1; i <= 199; i++) timings.add(took(i));
    expect(timings.summary()).toMatchObject({ count: 200, slowestTotalMs: 1_000_000 });

    timings.add(took(200));

    expect(timings.summary()).toMatchObject({ count: 200, medianTotalMs: 100.5, slowestTotalMs: 200 });
  });
});
