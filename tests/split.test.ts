import { describe, expect, test } from 'vitest';
import { closedExcerpt, closeSpoiler } from '../src/discord/split';

/** Cuts a text and closes the spoiler it may end in. */
const cutAt = (whole: string, cut: number): string => closeSpoiler(whole.slice(0, cut), whole, cut);

describe('closeSpoiler', () => {
  test('closes a spoiler that the cut falls into, wherever in it that is', () => {
    const whole = 'He ||did it|| after all';

    expect(cutAt(whole, 5)).toBe('He ||||');
    expect(cutAt(whole, 8)).toBe('He ||did||');
    // Between the two bars at its end.
    expect(cutAt(whole, 12)).toBe('He ||did it|||');
  });

  test('leaves the start alone when the cut is before a spoiler or behind it', () => {
    const whole = 'He ||did it|| after all, ||twice||';

    for (const cut of [2, 4, 13, 20, whole.length]) expect(cutAt(whole, cut)).toBe(whole.slice(0, cut));
  });

  test('closes the second of two', () => {
    expect(cutAt('||one|| and ||two||', 16)).toBe('||one|| and ||tw||');
  });

  test.each([
    ['bars that nothing closes', 'if (a || b) go on'],
    ['bars in code', 'write `a || b || c` there'],
    ['bars in code with more backticks', 'write ``a ` || b || c`` there'],
    ['bars in a code block', '```js\na || b || c;\n``` there'],
    ['escaped bars', 'not \\|\\| hidden \\|\\| here'],
  ])('leaves %s as they are', (_, whole) => {
    for (let cut = 0; cut <= whole.length; cut++) expect(cutAt(whole, cut)).toBe(whole.slice(0, cut));
  });

  test('closes one after a backtick that begins no code', () => {
    expect(cutAt('it`s ||the butler|| again', 11)).toBe('it`s ||the ||');
  });

  test('is quick with any text', () => {
    const before = performance.now();
    for (const mark of ['`', '``` ', '` ', '|', '|| ', '\\', '`|']) cutAt(mark.repeat(6_000), 200);
    expect(performance.now() - before).toBeLessThan(2_000);
  });
});

describe('closedExcerpt', () => {
  test('gives a short text as it is, but for a code block that is open', () => {
    expect(closedExcerpt('a || b')).toBe('a || b');
    expect(closedExcerpt('||a|| b')).toBe('||a|| b');
    expect(closedExcerpt('```\na')).toBe('```\na\n```');
  });

  test('closes what the cut falls into, the code block before the spoiler around it', () => {
    const long = 'x'.repeat(300);

    expect(closedExcerpt(`||${long}||`)).toBe(`||${'x'.repeat(198)}…||`);
    expect(closedExcerpt(`||\`\`\`${long}\`\`\`||`)).toBe(`||\`\`\`${'x'.repeat(195)}…\n\`\`\`||`);
    expect(closedExcerpt(`a || ${long}`)).toBe(`a || ${'x'.repeat(195)}…`);
  });
});
