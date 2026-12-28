import { textBeforeTags } from './textToolCalls';

/**
 * The tags some models put around their thinking, ahead of the answer. In an answer in one piece the gateway takes it
 * out; in a stream it stays in the text.
 */
const THINKING = '<think>';
const THOUGHT = '</think>';

/**
 * Leaves out what the model thought before it answered.
 *
 * @param content The text as it came.
 * @param ended Whether the model has said all it wanted to say. A tag that is still open then began no thinking: the
 * model wrote about it, and it belongs to the answer.
 * @returns The answer in it: nothing while the thinking has not ended.
 */
export function withoutThinking(content: string, ended: boolean): string {
  const text = content.trimStart();
  if (!text.startsWith(THINKING)) return content;
  const end = text.indexOf(THOUGHT);
  if (end >= 0) return text.slice(end + THOUGHT.length);
  return ended ? content : '';
}

/**
 * The part of a text that can be shown while the rest is still being written.
 *
 * @param content The text so far.
 * @returns It, trimmed, without the model's thinking and up to where a written tool call begins or may begin.
 */
export function settledText(content: string): string {
  if (THINKING.startsWith(content.trimStart())) return '';
  return textBeforeTags(withoutThinking(content, false)).trim();
}
