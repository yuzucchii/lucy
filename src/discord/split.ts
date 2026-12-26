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
