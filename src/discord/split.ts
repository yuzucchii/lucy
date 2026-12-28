/** The most characters Discord takes in one message. */
export const DISCORD_MESSAGE_LIMIT = 2000;

/** The most that is shown of a text of which only the start is of use. */
const EXCERPT = 200;

/**
 * The start of a text, marked when it goes on. For a reason or a title, never for what is to be confirmed.
 *
 * @param text The text.
 * @returns At most its first 200 characters.
 */
export function excerpt(text: string): string {
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT).toWellFormed()}…` : text;
}

/**
 * Closes a code block that a text leaves open: Discord shows an open one as plain text with its backticks.
 *
 * @param text A text that ends early.
 * @returns The text, with a last line that closes the block if one is open.
 */
export function closeCodeBlock(text: string): string {
  const fences = text.split('```').length - 1;
  if (fences % 2 === 0) return text;
  const lastLine = text.slice(text.lastIndexOf('\n') + 1);
  return `${text}${lastLine ? '\n' : ''}${lastLine.startsWith('> ') ? '> ' : ''}\`\`\``;
}

/**
 * What Discord reads as one piece, from its start on: an escaped mark, a code block, code in a line, and a spoiler. What
 * begins first counts, so `||` in code hides nothing. A row of backticks is looked at from its first one only: tried
 * from each, a long row of them would take forever.
 */
const PIECE = /\\[^0-9A-Za-z\s]|```[\s\S]+?```|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|(?<spoiler>\|\|[\s\S]+?\|\|)/g;

/**
 * Closes a spoiler that the end of a cut text falls into: Discord shows one without its end to everybody.
 *
 * @param start The start of a text, with what was added to it since.
 * @param whole The whole text, which says whether something is a spoiler.
 * @param cut How many characters of the whole text the start has.
 * @returns The start, with the end of the spoiler if there is one to close.
 */
export function closeSpoiler(start: string, whole: string, cut: number): string {
  for (const { index, 0: piece, groups } of whole.matchAll(PIECE)) {
    if (index >= cut) break;
    // Before both of its bars are there nothing of it is shown.
    if (groups?.spoiler !== undefined && index + 2 <= cut && cut < index + piece.length) return `${start}||`;
  }
  return start;
}

/**
 * The start of a message as {@link excerpt} gives it, with the code block and the spoiler closed that it ends in.
 *
 * @param text The text of the message.
 * @returns At most its first 200 characters, and what closes them.
 */
export function closedExcerpt(text: string): string {
  // The spoiler last: a code block can be inside one, and nothing in a code block is one.
  return closeSpoiler(closeCodeBlock(excerpt(text)), text, EXCERPT);
}

/** An opening or closing code fence, possibly inside a quote. */
const FENCE = /^(> )?```([^`\s]*)/;

interface Fence {
  opener: string;
  closer: string;
}

/**
 * Splits an answer into Discord messages at line breaks. A code block or quote that crosses a boundary is
 * closed and opened again, so that each message renders on its own.
 *
 * @param text The answer.
 * @param limit The most characters per message.
 * @returns The messages, in order.
 */
export function splitMessage(text: string, limit: number = DISCORD_MESSAGE_LIMIT): string[] {
  const chunks: string[] = [];
  let lines: string[] = [];
  let length = 0;
  /** The code block the next line is inside. */
  let fence: Fence | undefined;

  const push = (line: string): void => {
    length += line.length + (lines.length ? 1 : 0);
    lines.push(line);
  };
  const flush = (): void => {
    if (fence) lines.push(fence.closer);
    const chunk = lines.join('\n');
    if (chunk.trim()) chunks.push(chunk);
    lines = [];
    length = 0;
    if (fence) push(fence.opener);
  };

  for (const original of text.split('\n')) {
    const marker = FENCE.exec(original);
    let after: Fence | undefined = fence;
    if (marker) {
      const quote = marker[1] ?? '';
      after = fence ? undefined : { opener: `${quote}\`\`\`${marker[2]}`, closer: `${quote}\`\`\`` };
    }
    // Room to keep for closing the block that is open once this line is added.
    const reserve = after ? after.closer.length + 1 : 0;
    if (lines.length && length + 1 + original.length + reserve > limit) flush();

    const quote = original.startsWith('> ') ? '> ' : '';
    const room = limit - (fence ? fence.opener.length + fence.closer.length + 2 : reserve);
    let line = original;
    while (line.length > room) {
      const space = line.lastIndexOf(' ', room);
      let cut = space > room / 2 ? space : room;
      // Never cut a surrogate pair (emoji) in half.
      const code = line.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut--;
      push(line.slice(0, cut));
      flush();
      line = quote + line.slice(cut);
    }
    push(line);
    fence = after;
  }
  fence = undefined;
  flush();
  return chunks;
}
