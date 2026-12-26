import { z } from 'zod';

/** The kinds of thing that are noted about a person. Anything that fits none of them is not noted. */
export const DETAIL_CATEGORIES = ['role', 'interest', 'preference', 'skill', 'project'] as const;

/** One of {@link DETAIL_CATEGORIES}. */
export type DetailCategory = (typeof DETAIL_CATEGORIES)[number];

/** Accepts a {@link DetailCategory}. */
export const detailCategorySchema = z.enum(DETAIL_CATEGORIES);

/** The most characters one detail may have. */
export const DETAIL_MAX_CHARS = 200;

/** One thing noted about a person, and where it was said: that decides who may be told. */
export interface Detail {
  /** What kind of thing it is. */
  category: DetailCategory;
  /** What is noted, on one line. */
  text: string;
  /** The server it was said in. */
  guildId: string;
  /** The channel or thread it was said in. */
  channelId: string;
  /** The message it was taken from. */
  messageId: string;
  /** The day that message was written, as YYYY-MM-DD. */
  date: string;
}

const LINE =
  /^- \((?<category>[a-z]+)\) (?<text>.+) <!-- guild=(?<guildId>\d+) channel=(?<channelId>\d+) message=(?<messageId>\d+) date=(?<date>\d{4}-\d{2}-\d{2}) -->$/;

const lineSchema = z.object({
  category: detailCategorySchema,
  text: z.string().min(1),
  guildId: z.string(),
  channelId: z.string(),
  messageId: z.string(),
  date: z.string(),
});

/**
 * Puts a text on one line, without anything that would read as the start or the end of a source marker.
 *
 * @param text The text.
 * @returns The clean text.
 */
export function cleanDetailText(text: string): string {
  return text
    .replace(/<!--|-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The line a detail is written as in a profile file.
 *
 * @param detail The detail.
 * @returns The line.
 */
export function formatDetail({ category, text, guildId, channelId, messageId, date }: Detail): string {
  return `- (${category}) ${text} <!-- guild=${guildId} channel=${channelId} message=${messageId} date=${date} -->`;
}

/**
 * Reads the details of a profile file. A line that does not say where it comes from is left out: who may be told
 * could not be decided.
 *
 * @param file The text of the file.
 * @returns The details, in the order of the file.
 */
export function parseProfile(file: string): Detail[] {
  return file.split('\n').flatMap((line: string): Detail[] => {
    const parsed = lineSchema.safeParse(LINE.exec(line)?.groups);
    return parsed.success ? [parsed.data] : [];
  });
}
