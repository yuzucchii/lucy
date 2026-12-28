import { describe, expect, test } from 'vitest';
import { JoinedQuestions } from '../../src/lucy';

describe('the messages of a question', () => {
  test('are known by the last of them, and only when there were several', () => {
    const joined = new JoinedQuestions();
    joined.add(['1', '2', '3']);
    joined.add(['4']);
    joined.add([]);

    expect(joined.before('3')).toEqual(['1', '2']);
    for (const id of ['1', '2', '4', '5']) expect(joined.before(id)).toEqual([]);
  });

  test('are those of the latest time it was asked', () => {
    const joined = new JoinedQuestions();
    joined.add(['1', '2', '3']);
    // One of them was deleted before it was asked again.
    joined.add(['2', '3']);

    expect(joined.before('3')).toEqual(['2']);
  });

  test('are forgotten, the oldest question first, when there are more than 200', () => {
    const joined = new JoinedQuestions();
    for (let i = 0; i < 200; i++) joined.add([`a${i}`, `b${i}`]);
    // Asked again, so it is not the oldest any more.
    joined.add(['a0', 'b0']);

    joined.add(['a200', 'b200']);

    expect(joined.before('b0')).toEqual(['a0']);
    expect(joined.before('b1')).toEqual([]);
    expect(joined.before('b2')).toEqual(['a2']);
    expect(joined.before('b200')).toEqual(['a200']);
  });
});
