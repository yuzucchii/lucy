/**
 * How texts of other people stand in the prompt. Only the app writes at the start of a line outside of a fence, so
 * nothing in a message, a note, a file or a name can pass for a section, for another message or for its number.
 */

/** Whatever a reader may take for the end of a line. */
const LINE_END = /\r\n?|[\n\v\f\u0085\u2028\u2029]/g;

const INDENT = '    ';

/** What a name may be made of to stand there as it is: nothing that ends a name or begins something else. */
const PLAIN_NAME = /^[\p{L}\p{M}\p{N}\p{Extended_Pictographic}\p{RI}\p{Emoji_Modifier}\u200d ._'’~-]+$/u;

/** The same for a channel. The author comes right after it, so there is no space in it either. */
const PLAIN_CHANNEL = /^[^\s:"[\]]+$/u;

/** The word `you`, by which the bot knows its own messages, in any letters that look like it. */
const LIKE_YOU =
  /(?<![\p{L}\p{N}])[yуүγʏ][^\p{L}\p{N}]*[oоοօ0][^\p{L}\p{N}]*[uυսᴜ](?![\p{L}\p{N}])/iu;

/**
 * Puts a text on one line.
 *
 * @param text The text.
 * @returns It without line ends.
 */
export function oneLine(text: string): string {
  return text.replace(LINE_END, ' ');
}

/**
 * Lets a text go on from where a line has begun.
 *
 * @param text The text.
 * @returns It with every line but the first indented.
 */
export function continued(text: string): string {
  return text.replace(LINE_END, `\n${INDENT}`);
}

/**
 * Sets a text apart from what the app writes.
 *
 * @param text The text.
 * @returns It with every line indented.
 */
export function indented(text: string): string {
  return `${INDENT}${continued(text)}`;
}

/**
 * Sets a text apart without changing it.
 *
 * @param text The text.
 * @returns It between two fences that are longer than any in it, so that it cannot end its own.
 */
export function fenced(text: string): string {
  let longest = 2;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * The name of a person as the model reads it.
 *
 * @param name The name they go by.
 * @returns The name, in quotation marks when it could be read as something else: as `you`, or as more than a name.
 */
export function personName(name: string): string {
  const letters = name.normalize('NFKD').replace(/\p{M}/gu, '');
  return PLAIN_NAME.test(name) && !LIKE_YOU.test(letters) ? name : quotedName(name);
}

/**
 * The name of a channel as the model reads it. A thread is called whatever its author likes.
 *
 * @param name The name, without the `#`.
 * @returns The name after a `#`, in quotation marks when it could be read as more than a name.
 */
export function channelLabel(name: string): string {
  return `#${PLAIN_CHANNEL.test(name) ? name : quotedName(name)}`;
}

/**
 * A name in quotation marks.
 *
 * @param name The name.
 * @returns It on one line, with marks of its own escaped.
 */
export function quotedName(name: string): string {
  return JSON.stringify(oneLine(name));
}
