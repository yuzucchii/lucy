/**
 * Tool calls that a model wrote into its text. Tencent's Hy models mark a call with control tags that end in a suffix
 * of their checkpoint, such as `<tool_calls:6124c78e>`. The provider turns those into the calls of its answer; when it
 * fails to, they arrive as the reply's text:
 *
 * ```
 * <tool_calls:S><tool_call:S>NAME<arg_key:S>KEY</arg_key:S><arg_value:S>VALUE</arg_value:S></tool_call:S></tool_calls:S>
 * ```
 *
 * A text value stands as it is, any other as JSON. Some checkpoints put a `<tool_sep:S>` after the name, and line
 * breaks between the parts.
 */

import { z } from 'zod';

/** A call as it was written in a text. */
export interface WrittenCall {
  /** The tool. */
  name: string;
  /** Its arguments, as JSON. */
  arguments: string;
}

/** A reply that holds tool-call tags. */
export interface MarkedReply {
  /** What the model wrote before its first tag. */
  text: string;
  /** The calls, when the tags make up whole calls and nothing follows them. */
  calls?: WrittenCall[];
}

/** A tool a written call may be for: how its arguments are to be read. */
export interface WrittenTool {
  /** What the model calls it by. */
  name: string;
  /** The JSON schema of its arguments. */
  parameters: Record<string, z.core.util.JSONType>;
}

/** The names of the tags. Only with a suffix are they control tags and not words about them. */
const TAG_NAMES = ['tool_calls', 'tool_call', 'tool_sep', 'arg_key', 'arg_value'] as const;
const NAMES = `(?:${TAG_NAMES.join('|')})`;
/** One tag, opening or closing. The last one of a text may be cut off anywhere in its suffix. */
const TAG = new RegExp(`</?${NAMES}:(?:[\\w-]+>|[\\w-]*$)`);
/** The end of a text that may be the beginning of a tag, up to its suffix. */
const TAG_BEGUN = /<\/?(\w*)$/;
/** The `<` that starts a tag. */
const TAG_START = new RegExp(`<(?=/?${NAMES}:[\\w-]+>)`, 'g');
/** The tag that opens the calls of a reply. */
const OPENING = /<tool_calls:([\w-]+)>/;

const propertiesSchema = z.object({ properties: z.record(z.string(), z.unknown()).optional() });
const textPropertySchema = z.object({ type: z.literal('string') });

/** A value as its tool takes it: text as it stands, anything else read as JSON where it is JSON. */
function readValue(written: string, tool: WrittenTool | undefined, key: string): z.core.util.JSONType {
  const property = propertiesSchema.safeParse(tool?.parameters).data?.properties?.[key];
  if (textPropertySchema.safeParse(property).success) return written;
  let json: unknown;
  try {
    json = JSON.parse(written);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Left as written: the tool says what is wrong with it, as of any argument.
    return written;
  }
  return z.json().parse(json);
}

/** The calls of `block`, which is what follows the opening tag; nothing unless it is whole and ends there. */
function readCalls(block: string, suffix: string, tools: readonly WrittenTool[]): WrittenCall[] | undefined {
  const call = new RegExp(`\\s*<tool_call:${suffix}>\\s*([^<\\s]+)\\s*(?:<tool_sep:${suffix}>)?`, 'y');
  const pair = new RegExp(
    `\\s*<arg_key:${suffix}>([^<]*)</arg_key:${suffix}>\\s*<arg_value:${suffix}>([\\s\\S]*?)</arg_value:${suffix}>`,
    'y',
  );
  const callEnd = new RegExp(`\\s*</tool_call:${suffix}>`, 'y');
  const end = new RegExp(`\\s*</tool_calls:${suffix}>\\s*$`, 'y');

  let at = 0;
  const next = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(block);
    if (match) at = pattern.lastIndex;
    return match;
  };

  const calls: WrittenCall[] = [];
  for (let opened = next(call); opened; opened = next(call)) {
    const [, name = ''] = opened;
    const tool = tools.find((offered: WrittenTool): boolean => offered.name === name);
    const args: [string, z.core.util.JSONType][] = [];
    for (let found = next(pair); found; found = next(pair)) {
      const [, key = '', value = ''] = found;
      args.push([key.trim(), readValue(value, tool, key.trim())]);
    }
    if (!next(callEnd)) return undefined;
    calls.push({ name, arguments: JSON.stringify(Object.fromEntries(args)) });
  }
  return calls.length && next(end) ? calls : undefined;
}

/**
 * Reads a reply that holds tool-call tags.
 *
 * @param content The reply's text.
 * @param tools The tools that were on offer.
 * @returns What stands before the tags and the calls they make up, or nothing when the text holds no such tag.
 */
export function readMarkedReply(content: string, tools: readonly WrittenTool[]): MarkedReply | undefined {
  const first = TAG.exec(content);
  if (!first) return undefined;
  const text = content.slice(0, first.index).trim();
  const opening = OPENING.exec(content);
  // Another tag ahead of the calls: they are not a block of their own.
  if (!opening || opening.index !== first.index) return { text };
  const [tag, suffix = ''] = opening;
  return { text, calls: readCalls(content.slice(opening.index + tag.length), suffix, tools) };
}

/**
 * Leaves out everything from the first tag on, of a text that is still being written.
 *
 * @param content The text so far.
 * @returns What stands before the first tag, or before the last characters when they may yet turn out to begin one.
 */
export function textBeforeTags(content: string): string {
  const tag = TAG.exec(content);
  if (tag) return content.slice(0, tag.index);
  const begun = TAG_BEGUN.exec(content);
  if (!begun) return content;
  const [, letters = ''] = begun;
  const mayBeTag = TAG_NAMES.some((name: string): boolean => name.startsWith(letters));
  return mayBeTag ? content.slice(0, begun.index) : content;
}

/**
 * Leaves out the tag within which a text was cut off. A text with a whole tag stays as it is: a call was being written,
 * and what stands before it is not all the model wanted to say.
 *
 * @param content The text, up to where it was cut off.
 * @returns What stands before the tag that was just beginning.
 */
export function withoutCutTag(content: string): string {
  return TAG.exec(content)?.[0].endsWith('>') ? content : textBeforeTags(content);
}

/**
 * Takes the force out of tool-call tags in a text the model is given, so that nothing a user or a tool wrote can pass
 * for a control tag, or come back in a reply as a call.
 *
 * @param text The text.
 * @returns It, with `‹` where a tag began with `<`.
 */
export function defuseToolTags(text: string): string {
  return text.replace(TAG_START, '‹');
}
