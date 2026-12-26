import type { StoredMessage } from '../storage/messageStore';

type Attachment = StoredMessage['attachments'][number];

/** A mark for left-out text, `[...]`, at the very start: an answer leaves nothing out before its first word. */
const LEADING_ELISION = /^\s*(?:\[(?:\.{3}|…)\]\s*)+/;

/**
 * The link to a message.
 *
 * @param message The message.
 * @returns The link.
 */
export function jumpLink(message: StoredMessage): string {
  return `https://discord.com/channels/${message.guildId}/${message.channelId}/${message.id}`;
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\*_~`|>[\]#]/g, '\\$&');
}

/**
 * A stored message word for word, with its author, time and jump link.
 *
 * @param message The message.
 * @returns The quote.
 */
export function quoteMessage(message: StoredMessage): string {
  const seconds = Math.floor(message.createdAt / 1000);
  const header = `**${escapeMarkdown(message.authorName)}** in <#${message.channelId}> · <t:${seconds}:f> · ${jumpLink(message)}`;
  const body = [message.content, message.extraText, ...message.attachments.map((a: Attachment): string => `📎 ${a.name}`)]
    .filter(Boolean)
    .join('\n');
  return `${header}\n${(body || '*(no text)*').replace(/^/gm, '> ')}`;
}

/**
 * Puts the stored messages in the places where the model cited them.
 *
 * @param answer The model's answer.
 * @param refs The messages it was given, by number.
 * @returns The answer as it is sent.
 */
export function renderAnswer(answer: string, refs: ReadonlyMap<number, StoredMessage>): string {
  // One pass over the model's text, so that nothing inside a quoted message is ever rewritten.
  return answer
    .replace(LEADING_ELISION, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(
      /[ \t]*\[\[#?(\d+)\]\][ \t]*|\[#(\d+)\]/g,
      (match: string, quoted: string | undefined, linked: string | undefined, offset: number, whole: string): string => {
        const message = refs.get(Number(quoted ?? linked));
        if (!message) return '';
        if (linked) return jumpLink(message);
        const before = offset === 0 || whole[offset - 1] === '\n' ? '' : '\n';
        const rest = whole.slice(offset + match.length);
        const after = rest === '' || rest.startsWith('\n') ? '' : '\n';
        return `${before}${quoteMessage(message)}${after}`;
      },
    )
    .trim();
}
