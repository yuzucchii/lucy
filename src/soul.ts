import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AccessList } from './access';
import { Refusal } from './refusal';
import { serialQueue } from './serialQueue';
import { type Character, type CharacterFolder, loadCharacters, type UnreadableCharacter } from './souls';

/**
 * What names the starter among the ready-made personalities. No file in their folder can have this id, because their
 * names start with a letter or a digit.
 */
export const STARTER_ID = '_starter';

/** What the owner is told when they choose a character that is not there. */
export const CHARACTER_GONE = 'That character is not there any more. See who is with /soul presets.';

/** How the starter is offered among them. */
const STARTER = { id: STARTER_ID, name: 'Starter', tagline: 'The one I come with' } as const;

/** Where the personality lives and who may change it. */
export interface SoulOptions {
  /** The owner's own file. */
  path: string;
  /** The starter personality, used while there is no own file. */
  examplePath: string;
  /** The folder of the ready-made personalities the owner can choose from. */
  presetsPath: string;
  /** Says who the owner is: only they may read and change the personality. */
  access: Pick<AccessList, 'requireOwner'>;
  /** The most characters that go into a prompt. */
  maxChars: number;
  /**
   * Told of each file in the folder of the ready-made personalities that was left out, once for each reason. It goes to
   * the console when absent.
   */
  onUnreadable?: (left: UnreadableCharacter) => void;
}

/** The personality as it stands. */
export interface SoulFile {
  /** The personality itself, without surrounding white space. */
  text: string;
  /** Whether it is the owner's own file and not the starter. */
  own: boolean;
  /** The name of the ready-made personality whose text it is, word for word; none when it is a text of its own. */
  character?: string;
}

/** What is in use after a change. */
export interface SoulChange {
  /** The personality from now on. */
  soul: SoulFile;
  /** The id of the last change, which {@link Soul.undo} takes back; none when there is nothing to take back. */
  undo?: string;
}

/**
 * What is kept of the last change. Files from before changes had ids hold the text alone; `/soul undo` reads those too.
 */
const keptSchema = z.object({
  /** The personality from before it: the text of the owner's file, or null when there was none. */
  text: z.string().nullable(),
  /** Its id, which the button that takes it back carries. */
  id: z.uuid().optional(),
  /** The id of the change it took back, when it was an undo. */
  undone: z.uuid().optional(),
});

/** What is kept of the last change. */
type Kept = z.infer<typeof keptSchema>;

async function bytesIfThere(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readIfThere(path: string): Promise<string | undefined> {
  return (await bytesIfThere(path))?.toString('utf8').trim();
}

/** Names a file that was left out, where nobody else is told of it. */
function warnOf({ file, reason }: UnreadableCharacter): void {
  console.warn(`Left the character ${file} out: ${reason}`);
}

/**
 * The bot's personality. It is read from disk for every answer, so that hand edits count. Only the methods that
 * take the owner's Discord user id change it; nothing the model says reaches them.
 */
export class Soul {
  /** Two changes at once would each keep the same personality, and one of them would be lost. */
  private readonly oneByOne = serialQueue();
  /** The files that were told of, each with its reason. The folder is read often, and they would fill the log. */
  private readonly told = new Set<string>();

  /**
   * @param options The files, the access list, the size limit and who is told of files that cannot be read.
   */
  constructor(
    /** The files, the access list, the size limit and who is told of files that cannot be read. */
    private readonly options: SoulOptions,
  ) {}

  /**
   * What goes into the system prompt.
   *
   * @returns The text, and whether the file is too long and only its start is used.
   */
  async personality(): Promise<{ text: string; cut: boolean }> {
    const { text } = await this.read();
    return { text: this.start(text), cut: text.length > this.options.maxChars };
  }

  /**
   * Reads the personality for the owner.
   *
   * @param userId Who asks.
   * @returns The personality, and which of the ready-made ones it is.
   */
  async view(userId: string): Promise<SoulFile> {
    this.authorize(userId);
    return this.named();
  }

  /**
   * Gives the personalities the owner can choose from. They are read anew each time, so a file added counts at once.
   *
   * @param userId Who asks.
   * @returns The starter and those of the folder, and what was left out of it.
   */
  async characters(userId: string): Promise<CharacterFolder> {
    this.authorize(userId);
    return this.choice();
  }

  /**
   * Gives one of the personalities the owner can choose from.
   *
   * @param userId Who asks.
   * @param id Which one.
   * @returns The personality.
   */
  async character(userId: string, id: string): Promise<Character> {
    const { characters } = await this.characters(userId);
    const found = characters.find((character: Character): boolean => character.id === id);
    if (!found) throw new Refusal(CHARACTER_GONE);
    return found;
  }

  /**
   * Makes a ready-made personality the one in use. The starter is used by having no file of one's own.
   *
   * @param userId Who chooses.
   * @param id Which one.
   * @returns What is in use now.
   */
  async use(userId: string, id: string): Promise<SoulChange> {
    const { text } = await this.character(userId, id);
    return this.change(id === STARTER.id ? null : text);
  }

  /**
   * The text to fill the edit form with.
   *
   * @param userId Who asks.
   * @returns The whole text.
   */
  async editable(userId: string): Promise<string> {
    this.authorize(userId);
    const { text } = await this.read();
    // Saving a shortened form would silently drop the rest of the file.
    if (text.length > this.options.maxChars) {
      throw new Refusal(
        `The file has ${text.length} characters and the form holds ${this.options.maxChars}. Shorten it by hand.`,
      );
    }
    return text;
  }

  /**
   * Replaces the owner's personality and keeps the one before.
   *
   * @param userId Who saves.
   * @param text The new text.
   * @returns What is in use now, once it is written.
   */
  async save(userId: string, text: string): Promise<SoulChange> {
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
    return this.change(personality.data);
  }

  /**
   * Removes the owner's file, which brings the starter back, and keeps what was in it.
   *
   * @param userId Who resets.
   * @returns What is in use now, once it is removed.
   */
  async reset(userId: string): Promise<SoulChange> {
    this.authorize(userId);
    return this.change(null);
  }

  /**
   * Brings back the personality from before the last change and keeps the present one in its place, so that doing it
   * again takes it back.
   *
   * @param userId Who undoes.
   * @param change The id of the change to take back, as {@link SoulChange.undo} gave it. Any but the last one is refused.
   *   When it has just been taken back nothing changes, so a button pressed twice does its work once. The last change is
   *   taken back when absent.
   * @returns What is in use now.
   */
  async undo(userId: string, change?: string): Promise<SoulChange> {
    this.authorize(userId);
    return this.oneByOne(async (): Promise<SoulChange> => {
      const kept = await this.kept();
      if (kept === undefined) throw new Refusal('There is nothing to undo: no change has been made yet.');
      if (change !== undefined && change === kept.undone) return this.outcome();
      if (change !== undefined && change !== kept.id) {
        throw new Refusal('The personality has been changed since. Use /soul undo to take back the last change.');
      }
      const current = await this.ownText();
      // Someone put it back by hand, or the bot was ended in the middle of a change.
      if (kept.text === current) {
        throw new Refusal('There is nothing to undo: what was there before the last change is in use already.');
      }
      await this.write(kept.text, { text: current, id: randomUUID(), undone: kept.id });
      return this.outcome();
    });
  }

  /** As much of a text as goes into a prompt. */
  private start(text: string): string {
    // A cut in the middle of an emoji would leave half a character.
    return text.slice(0, this.options.maxChars).toWellFormed();
  }

  /** Puts a text in the owner's file, or removes the file for null, and keeps what was there. */
  private async change(text: string | null): Promise<SoulChange> {
    return this.oneByOne(async (): Promise<SoulChange> => {
      const before = await this.ownText();
      // Saving the same again is no change: it would put the kept personality out of reach.
      if (text !== before) await this.write(text, { text: before, id: randomUUID() });
      return this.outcome();
    });
  }

  /** Says what is in use and what can be brought back. */
  private async outcome(): Promise<SoulChange> {
    const [kept, current] = [await this.kept(), await this.ownText()];
    return { soul: await this.named(), undo: kept?.text === current ? undefined : kept?.id };
  }

  /** Writes the owner's file, or removes it for null, and what to keep of this change. */
  private async write(text: string | null, kept: Kept): Promise<void> {
    const { path } = this.options;
    // Both are written beside the files and moved over them, so that an answer never reads half a file, and a full
    // disk changes nothing. The personality comes last: until then nothing has changed for anyone.
    const draft = `${path}.${randomUUID()}`;
    const keptDraft = `${path}.${randomUUID()}`;
    const formerlyKept = await bytesIfThere(this.keptPath);
    try {
      await writeFile(keptDraft, `${JSON.stringify(kept)}\n`, 'utf8');
      if (text !== null) await writeFile(draft, `${text}\n`, 'utf8');
      await rename(keptDraft, this.keptPath);
      try {
        await (text === null ? rm(path, { force: true }) : rename(draft, path));
      } catch (error) {
        await this.keepAgain(formerlyKept, keptDraft, error);
        throw error;
      }
    } catch (error) {
      await Promise.all([rm(draft, { force: true }), rm(keptDraft, { force: true })]);
      throw error;
    }
  }

  /** Puts back what was kept before a change that then failed, or removes what is kept when there was nothing. */
  private async keepAgain(formerlyKept: Buffer | undefined, draft: string, failure: unknown): Promise<void> {
    try {
      if (formerlyKept === undefined) {
        await rm(this.keptPath, { force: true });
      } else {
        await writeFile(draft, formerlyKept);
        await rename(draft, this.keptPath);
      }
    } catch (error) {
      throw new AggregateError(
        [failure, error],
        'The personality could not be changed, and what was kept for undo is lost.',
      );
    }
  }

  /** Where the last change is kept. */
  private get keptPath(): string {
    return `${this.options.path}.previous.json`;
  }

  /** Reads what is kept of the last change; undefined when none was made. */
  private async kept(): Promise<Kept | undefined> {
    const written = await readIfThere(this.keptPath);
    if (written === undefined) return undefined;
    try {
      return keptSchema.parse(JSON.parse(written));
    } catch (error) {
      throw new Error(`${this.keptPath} does not hold a personality to bring back.`, { cause: error });
    }
  }

  /** Reads the owner's file; null when there is none. */
  private async ownText(): Promise<string | null> {
    return (await readIfThere(this.options.path)) ?? null;
  }

  /** Reads the owner's file, or the starter when there is none. */
  private async read(): Promise<SoulFile> {
    const own = await this.ownText();
    if (own !== null) return { text: own, own: true };
    return { text: (await readIfThere(this.options.examplePath)) ?? '', own: false };
  }

  /** Reads the personality in use and finds out which of the ready-made ones it is. */
  private async named(): Promise<SoulFile> {
    const soul = await this.read();
    if (!soul.own) return { ...soul, character: STARTER.name };
    const { characters } = await this.choice();
    return { ...soul, character: characters.find(({ text }: Character): boolean => text === soul.text)?.name };
  }

  /** Reads the starter and the folder of the ready-made personalities, and tells of what was left out. */
  private async choice(): Promise<CharacterFolder> {
    const { examplePath, presetsPath, maxChars } = this.options;
    const starter = await readIfThere(examplePath);
    const { characters, unreadable } = await loadCharacters(presetsPath, maxChars);
    unreadable.forEach((left: UnreadableCharacter): void => this.tell(left));
    return { characters: [...(starter ? [{ ...STARTER, text: this.start(starter) }] : []), ...characters], unreadable };
  }

  /** Tells of a file that was left out, unless that was told already. */
  private tell(left: UnreadableCharacter): void {
    const { onUnreadable = warnOf } = this.options;
    const mark = JSON.stringify([left.file, left.reason]);
    if (this.told.has(mark)) return;
    this.told.add(mark);
    onUnreadable(left);
  }

  /** Refuses everyone but the owner. */
  private authorize(userId: string): void {
    this.options.access.requireOwner(userId);
  }
}
