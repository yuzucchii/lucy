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
      // Spaces are looked at from their first one only: tried from each, a long row of them would take forever.
      /(?:(?<![ \t])[ \t]+)?\[\[#?(\d+)\]\][ \t]*|\[#(\d+)\]/g,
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

/**
 * What matches as a whole and without a mark, so that marks inside it are passed over: a code block, which without its
 * end goes on to the end of the text only if it begins a line or an entry of a list, and a quoted line.
 */
const PASSED_OVER = /^[ \t]*(?:(?:[\-*+]|\d{1,9}[.\)])[ \t]+)*```[\s\S]*?(?:```|(?![\s\S]))|```[\s\S]*?```|^> .*/v;

/**
 * A reaction mark such as `[react 🎉]`, also a malformed one, unless it is the text of a link; or the start of one that
 * the end of the text cuts off, with one word at most: more words are something the answer says.
 */
const MARK =
  /\[react[ \t]+(?<emoji>\p{RGI_Emoji})[ \t]*\]|\[react(?![\w\-])(?:[^\]\n`]|`(?!``))*\](?!\()|\[r(?:e(?:a(?:c(?:t(?![\w\-])[ \t]*[^\s\[\]]*)?)?)?)?(?![\s\S])/v;

/**
 * The start of a mark that nothing closes. It is passed over together with what follows, because looking for the end of
 * the line again from each further start in it would take forever.
 */
const UNCLOSED = /\[react(?![\w\-])(?:[^\]\n`]|`(?!``))*/v;

/** The spaces before something, looked at from their first one only for the same reason. */
const SPACES = /(?:(?<![ \t])[ \t]+)?/v;

const REACTION_MARK = new RegExp(
  `${PASSED_OVER.source}|${SPACES.source}(?<mark>${MARK.source})|${UNCLOSED.source}`,
  'gmv',
);

/** How many reactions one answer may have. */
const MOST_REACTIONS = 2;

/** What a model wrote, apart from the reactions it wants to add. */
export interface TextWithReactions {
  /** The text without any reaction mark. */
  text: string;
  /** The emoji of the marks that count, in order. */
  reactions: string[];
}

/** A text whose reaction marks were taken out. */
interface Unmarked {
  /** What is left. */
  kept: string;
  /** The marks: the emoji of those that have exactly one, and where in `kept` each stood. */
  marks: { emoji: string | undefined; at: number }[];
  /** Whether a mark was the last thing in the text. */
  endsInMark: boolean;
}

/** Takes every reaction mark out of a text. */
function withoutMarks(text: string): Unmarked {
  const marks: Unmarked['marks'] = [];
  let kept = '';
  let read = 0;
  for (const match of text.matchAll(REACTION_MARK)) {
    if (match.groups?.mark === undefined) continue;
    kept += text.slice(read, match.index);
    marks.push({ emoji: match.groups.emoji, at: kept.length });
    read = match.index + match[0].length;
    // A mark at the start of a line leaves no indentation behind, and one alone on its line no empty line.
    if (kept === '' || kept.endsWith('\n')) read += /^[ \t]*\n?/.exec(text.slice(read))?.[0].length ?? 0;
  }
  return { kept: kept + text.slice(read), marks, endsInMark: marks.length > 0 && read === text.length };
}

/**
 * Takes the reaction marks out of an answer. Only those at its very start or end count, each with exactly one emoji.
 *
 * @param answer The model's answer.
 * @returns The text that is left, and at most two emoji.
 */
export function takeReactions(answer: string): TextWithReactions {
  const { kept, marks } = withoutMarks(answer.trimEnd());
  const start = kept.length - kept.trimStart().length;
  const end = kept.trimEnd().length;
  const reactions = marks.flatMap(({ emoji, at }: Unmarked['marks'][number]): string[] =>
    emoji !== undefined && (at <= start || at >= end) ? [emoji] : [],
  );
  return { text: kept.trim(), reactions: reactions.slice(0, MOST_REACTIONS) };
}

/**
 * What may still become a mark, or an emoji of which only half has arrived, at the end of a text. A reaction mark that
 * nothing closes matches elsewhere too: looking for the end of the text again from each further start in it would take
 * forever.
 */
const UNFINISHED =
  /\[react(?![\w-])[^\]\n]*|(?:\[(?:\[(?:#?\d*|#?\d+\])|#\d*|r|re|rea|reac)?|[\ud800-\udbff])$/g;

/** A citation at the end of a text that lacks its last bracket. */
const HALF_CITATION = /\[\[#?\d+\]$/;

/** What may still become a mark for left-out text, which is one only at the start. */
const UNFINISHED_ELISION = /^\s*\[(?:\.{1,3}|…)$/;

/** Cuts off what may still become something else at the end of a text. */
function settledPart(text: string): string {
  const settled = text.replace(UNFINISHED, (match: string, offset: number): string =>
    offset + match.length === text.length ? '' : match,
  );
  // An open `[react` hides the citation behind it from the pattern. The bracket after the number makes a mark of the
  // two, except where no mark counts, as in a code block: there it is a citation that lacks one more.
  const isHidden = settled === text && HALF_CITATION.test(text) && !withoutMarks(text).endsInMark;
  return isHidden ? text.replace(HALF_CITATION, '') : settled;
}

/**
 * Shows an answer that is still being written as `renderAnswer` will show it, without its reaction marks. A mark that
 * is not complete at its end is held back, so that nobody sees it turn into something else.
 *
 * @param text The model's answer so far.
 * @param refs The messages it was given, by number.
 * @returns The text to show for now.
 */
export function renderPartial(text: string, refs: ReadonlyMap<number, StoredMessage>): string {
  // Before the complete marks are taken out: what then stands at the end need not be what was written last.
  const begun = takeReactions(settledPart(text)).text.replace(LEADING_ELISION, '');
  return renderAnswer(begun.replace(UNFINISHED_ELISION, ''), refs);
}
