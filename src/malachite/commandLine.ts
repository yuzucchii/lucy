import { Refusal } from '../refusal';

/** Characters that do not show, or change the order of what shows around them. Line breaks and tabs do show. */
const UNSEEN = /[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/gu;
/** A word that reads the same without quotes. */
const PLAIN = /^[\p{L}\p{N}_@%+=:,./#…-]+$/u;

/**
 * Writes what cannot be seen as a `\uXXXX` escape, which in a JSON string still stands for the same character.
 *
 * @param text The text.
 * @returns The text with nothing hidden in it.
 */
export function visible(text: string): string {
  return text.replace(UNSEEN, (hidden: string): string =>
    Array.from({ length: hidden.length }, (_: unknown, i: number): string =>
      `\\u${hidden.charCodeAt(i).toString(16).padStart(4, '0')}`,
    ).join(''),
  );
}

/**
 * Splits a typed command line into the arguments of a program, without a shell. Quotes group words and a backslash
 * keeps the next character; nothing is expanded, so `$HOME`, `*`, `;`, `|` and `>` are ordinary characters.
 *
 * @param line What was typed.
 * @returns The arguments.
 */
export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  let word = '';
  let started = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    if (quote === "'") {
      if (char === quote) quote = undefined;
      else word += char;
    } else if (quote === '"') {
      const next = line.charAt(i + 1);
      if (char === quote) quote = undefined;
      // Inside double quotes a backslash only escapes a quote or itself, as in a shell.
      else if (char === '\\' && (next === '"' || next === '\\')) {
        word += next;
        i++;
      } else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === '\\') {
      if (i + 1 === line.length) throw new Refusal('The command ends in a single backslash.');
      word += line.charAt(++i);
      started = true;
    } else if (/\s/.test(char)) {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) throw new Refusal(`A ${quote} quote is not closed. Write \\${quote} for the character itself.`);
  if (started) words.push(word);
  return words;
}

/**
 * Writes one word as it could be typed, on one line, with what cannot be seen as an escape.
 *
 * @param word The word.
 * @returns It, in quotes when it does not read the same without.
 */
export function quoted(word: string): string {
  return PLAIN.test(word) ? word : visible(JSON.stringify(word));
}

/**
 * Writes a command as it could be typed, with what cannot be seen as an escape.
 *
 * @param args The arguments, one per element.
 * @param program The program they are for.
 * @returns One line.
 */
export function formatCommand(args: readonly string[], program: string = 'mlc'): string {
  return [program, ...args.map(quoted)].join(' ');
}
