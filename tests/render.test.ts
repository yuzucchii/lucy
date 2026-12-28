import { describe, expect, test } from 'vitest';
import { jumpLink, quoteMessage, renderAnswer, renderPartial, takeReactions } from '../src/discord/render';
import type { StoredMessage } from '../src/storage/messageStore';
import { message } from './helpers';

const quoted = message(4, 'As I said [react 🎉]\n[[1]] and [#1] stay');
const linked = message(1, 'the plan');
const REFS: ReadonlyMap<number, StoredMessage> = new Map([
  [4, quoted],
  [12, linked],
]);

/** What is shown after each further character of `text`. */
function growing(text: string): string[] {
  return Array.from({ length: text.length + 1 }, (_: unknown, end: number): string =>
    renderPartial(text.slice(0, end), REFS),
  );
}

describe('renderPartial', () => {
  const ANSWER = [
    '[react 🎉] [...] Here it is 😀:',
    '[[4]]',
    '[react hello]',
    'and [[#12]] inline, see [#12], [#99] and [a link](https://example.com).',
    '',
    '',
    '',
    '```ts',
    "const list = [1, [2]]; // [react 🎉]",
    '```',
    'Bye [react 👍🏽]',
  ].join('\n');

  test.each([
    ANSWER,
    'Use ``` for code. [react 🎉] It works, see [[4]]',
    '- Run\n  ```\n  [react 🎉]\n  ```\n- Done [react 🎉',
  ])('shows no broken mark at any point of an answer, and never takes back what it showed: %j', (answer: string) => {
    const steps = growing(answer);

    for (const [index, shown] of steps.entries()) {
      // What the app itself puts in place of a mark is not the model's text.
      const own = shown.replaceAll(quoteMessage(quoted), '').replace(/^ *```[\s\S]*?(```|(?![\s\S]))/gm, '');
      expect(own).not.toMatch(/\[(?:\[?#?\d*\]?|\.*|…|r|re|rea|reac|react.*)$/);
      expect(own).not.toMatch(/\[react|\[\[|\[#|\[\.|\[…/);
      // Half an emoji.
      expect(shown).not.toMatch(/\p{Surrogate}/u);
      if (index > 0) expect(shown.startsWith(steps[index - 1])).toBe(true);
    }
  });

  test.each(['list[ [react 🎉] and more', 'a[[react 🎉]', 'Use [react hooks for this\n[r] and [react 🎉]\nthat'])(
    'holds back only what stands at the very end of %j',
    (answer: string) => {
      for (const [index, shown] of growing(answer).entries()) {
        if (index > 0) expect(shown.startsWith(renderPartial(answer.slice(0, index - 1), REFS))).toBe(true);
      }
    },
  );

  test.each([
    // A code block that begins behind the marker of a list.
    '- ```\n  [react 🎉]\n  ```\nDone',
    '1. ```js\n[react 🎉]\n```\nDone',
    '  * 2) ```\n  [react 🎉]\n  ```',
    // A citation behind an open `[react` that is no mark where it stands.
    '> > word[react[[9]] and',
    '> see [react hooks [[#9]] and',
    '```\n[react [[9]] and',
    '- ```\n[react [[4]] and\n```',
    // The same where it is one.
    'Use [react hooks for this, see [[4]] and go on',
    'Look, [react [[9]] and',
    '> [[9][[9]] and',
  ])('never takes back what it showed of %j', (answer: string) => {
    for (const [index, shown] of growing(answer).entries()) {
      if (index > 0) expect(shown.startsWith(renderPartial(answer.slice(0, index - 1), REFS))).toBe(true);
    }
  });

  test.each([
    ['> > word[react[[9]', '> > word[react'],
    ['```\n[react [[9]', '```\n[react'],
    ['```\n[react [[#12]', '```\n[react'],
  ])('holds the citation back at the end of %j', (text: string, shown: string) => {
    expect(renderPartial(text, REFS)).toBe(shown);
  });

  test('takes a mark with half a citation in it for a mark, and leaves what stands before it', () => {
    expect(renderPartial('[[9] [react [[9]', REFS)).toBe('[[9]');
  });

  test('shows a complete answer as renderAnswer does', () => {
    expect(renderPartial(ANSWER, REFS)).toBe(renderAnswer(takeReactions(ANSWER).text, REFS));
    expect(renderPartial(ANSWER, REFS)).toContain(quoteMessage(quoted));
    expect(renderPartial(ANSWER, REFS)).toContain(`see ${jumpLink(linked)},`);
  });

  test.each(['[', '[[', '[[4', '[[4]', '[[#', '[[#4', '[[#4]', '[#', '[#1', '[r', '[react', '[react ', '[react 🎉', '[react 🎉 and'])(
    'holds %j back at the end',
    (mark: string) => {
      expect(renderPartial(`Look: ${mark}`, REFS)).toBe('Look:');
      expect(renderPartial(mark, REFS)).toBe('');
    },
  );

  test.each(['[.', '[..', '[...', '[…'])('holds %j back at the start only', (mark: string) => {
    expect(renderPartial(mark, REFS)).toBe('');
    expect(renderPartial(`He said ${mark}`, REFS)).toBe(`He said ${mark}`);
  });

  test.each(['[x', '[[x', '[#x', '[[4 x', '[reaction', '[1', '[react\nx'])(
    'shows %j, which cannot become a mark',
    (text: string) => {
      expect(renderPartial(`Look: ${text}`, REFS)).toBe(`Look: ${text}`);
    },
  );
});

describe('takeReactions', () => {
  test.each([
    ['[react 🎉] Well done!', 'Well done!', ['🎉']],
    ['Well done! [react 🎉]', 'Well done!', ['🎉']],
    ['[react 🎉]\nWell done!\n[react ❤️]', 'Well done!', ['🎉', '❤️']],
    ['[react 👨‍👩‍👧]', '', ['👨‍👩‍👧']],
    ['[react 🇩🇪] [react 👍🏽] [react 🎉] Hi', 'Hi', ['🇩🇪', '👍🏽']],
    ['Use ``` for code. [react 🎉]', 'Use ``` for code.', ['🎉']],
    ['Use ``` for code.\nWell done! [react 🎉]', 'Use ``` for code.\nWell done!', ['🎉']],
    ['Well done! [react 🎉] [react 👍', 'Well done!', ['🎉']],
  ])('reads the marks at the start and end of %j', (answer: string, text: string, reactions: string[]) => {
    expect(takeReactions(answer)).toEqual({ text, reactions });
  });

  test.each([
    ['Well [react 🎉] done', 'Well done'],
    ['One\n[react 🎉]\ntwo\n[react 🎉] three', 'One\ntwo\nthree'],
    ['[react hello] Hi', 'Hi'],
    ['Hi [react]', 'Hi'],
    ['Hi [react 🎉🎉]', 'Hi'],
    ['Hi [react🎉]', 'Hi'],
    ['Hi [react 🎉 now]', 'Hi'],
    ['Hi [react [react 🎉]', 'Hi'],
  ])('takes out of %j what does not count', (answer: string, text: string) => {
    expect(takeReactions(answer)).toEqual({ text, reactions: [] });
  });

  test.each(['[r', '[re', '[rea', '[reac', '[react', '[react ', '[react 🎉', '[react 🎉 ', '[react👨\u200d', '[react 🎉\n'])(
    'takes away %j, a mark that was cut off at the end',
    (cut: string) => {
      expect(takeReactions(`Well done! ${cut}`)).toEqual({ text: 'Well done!', reactions: [] });
    },
  );

  test.each([
    'See:\n```\n[react 🎉]\n```',
    'See:\n```\n[react 🎉]',
    'See:\n```\n[react 🎉',
    'See:\n  ```\n  [react 🎉]',
    '- ```\n  [react 🎉]',
    '1. ```js\n[react 🎉]',
    'See:\n  * 2) ```\n  [react 🎉]',
    'Use ``` [react 🎉] ``` for it',
    '> [react 🎉',
    'One [react 🎉\ntwo',
    'Read [reaction',
    'Use [react hooks for this',
    `Found:\n${quoteMessage(quoted)}`,
    'The [react docs](https://example.com) and a [reaction]',
  ])('leaves %j alone', (answer: string) => {
    expect(takeReactions(answer)).toEqual({ text: answer, reactions: [] });
  });
});

describe('a text of 50,000 characters', () => {
  test.each([' ', '\t', '\n', ' \n', '[', '[[', '[[1', '[#1', '[react ', '[react', '[react 🎉', '[react 🎉]\n', '[react x](', '```', '``` ', '> ', '1', '- ', '-  ', '1. ', '\n- ', '[react[[9]', '\n> [react[[9]'])(
    'made of %j holds nothing up',
    (piece: string) => {
      const text = `a${piece.repeat(50_000 / piece.length)}\nb`;
      const began = performance.now();
      renderPartial(text, REFS);
      renderAnswer(text, REFS);
      takeReactions(text);
      // It took seconds when the work grew with the square of the length, and takes milliseconds now.
      expect(performance.now() - began).toBeLessThan(500);
    },
  );
});
