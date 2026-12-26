import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { Refusal } from './refusal';

/** Where the personality lives and who may change it. */
export interface SoulOptions {
  /** The owner's own file. */
  path: string;
  /** The starter personality, used while there is no own file. */
  examplePath: string;
  /** The Discord user who may read and change the personality; undefined: nobody may. */
  ownerId: string | undefined;
  /** The most characters that go into a prompt. */
  maxChars: number;
}

/** The personality as it stands. */
export interface SoulFile {
  /** The personality itself, without surrounding white space. */
  text: string;
  /** Whether it is the owner's own file and not the starter. */
  own: boolean;
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * The bot's personality. It is read from disk for every answer, so that hand edits count. Only the methods that
 * take the owner's Discord user id change it; nothing the model says reaches them.
 */
export class Soul {
  /**
   * @param options The files, the owner and the size limit.
   */
  constructor(
    /** The files, the owner and the size limit. */
    private readonly options: SoulOptions,
  ) {}

  /**
   * What goes into the system prompt.
   *
   * @returns The text, and whether the file is too long and only its start is used.
   */
  async personality(): Promise<{ text: string; cut: boolean }> {
    const { text } = await this.read();
    const { maxChars } = this.options;
    // A cut in the middle of an emoji would leave half a character.
    return { text: text.slice(0, maxChars).toWellFormed(), cut: text.length > maxChars };
  }

  /**
   * Reads the personality for the owner.
   *
   * @param userId Who asks.
   * @returns The personality.
   */
  async view(userId: string): Promise<SoulFile> {
    this.authorize(userId);
    return this.read();
  }

  /**
   * The text to fill the edit form with.
   *
   * @param userId Who asks.
   * @returns The whole text.
   */
  async editable(userId: string): Promise<string> {
    const { text } = await this.view(userId);
    // Saving a shortened form would silently drop the rest of the file.
    if (text.length > this.options.maxChars) {
      throw new Refusal(
        `The file has ${text.length} characters and the form holds ${this.options.maxChars}. Shorten it by hand.`,
      );
    }
    return text;
  }

  /**
   * Replaces the owner's personality.
   *
   * @param userId Who saves.
   * @param text The new text.
   * @returns Once it is written.
   */
  async save(userId: string, text: string): Promise<void> {
    this.authorize(userId);
    const { maxChars } = this.options;
    const personality = z
      .string()
      .trim()
      .min(1, 'The personality is empty. Use /soul reset for the starter one.')
      .max(maxChars, `The personality may have at most ${maxChars} characters.`)
      .safeParse(text);
    if (!personality.success) {
      throw new Refusal(personality.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
    }
    // Written beside the file and moved over it, so that an answer never reads half a file.
    const draft = `${this.options.path}.${randomUUID()}`;
    await writeFile(draft, `${personality.data}\n`, 'utf8');
    await rename(draft, this.options.path);
  }

  /**
   * Removes the owner's file, which brings the starter back.
   *
   * @param userId Who resets.
   * @returns Once it is removed.
   */
  async reset(userId: string): Promise<void> {
    this.authorize(userId);
    await rm(this.options.path, { force: true });
  }

  /** Reads the owner's file, or the starter when there is none. */
  private async read(): Promise<SoulFile> {
    const own = await readIfThere(this.options.path);
    if (own !== undefined) return { text: own, own: true };
    return { text: (await readIfThere(this.options.examplePath)) ?? '', own: false };
  }

  /** Refuses everyone but the owner. */
  private authorize(userId: string): void {
    if (this.options.ownerId === undefined || userId !== this.options.ownerId) {
      throw new Refusal('Only the owner of this bot may see or change its personality.');
    }
  }
}
