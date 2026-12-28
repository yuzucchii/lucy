import { readdirSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { Command, ComponentCommand, ContextMenuCommand, EntryPointCommand, ModalCommand, SubCommand } from 'seyfert';
import { z } from 'zod';
import config from '../seyfert.config.mjs';

/** What Seyfert loads from a folder of its own. */
export const HANDLER_KINDS = ['commands', 'components', 'events'] as const;

/** One of {@link HANDLER_KINDS}. */
export type HandlerKind = (typeof HANDLER_KINDS)[number];

/** Accepts one of {@link HANDLER_KINDS}. */
export const handlerKindSchema = z.enum(HANDLER_KINDS);

/** Where the bot's commands and menus, its buttons, selects and forms, and its events are. */
export type HandlerFolders = Record<HandlerKind, string>;

/** Something a file exports to Seyfert. */
export interface Handler {
  /** The file. */
  path: string;
  /** Its default export: a class, or an event. */
  handler: unknown;
}

/** The classes of which a file's default export has to be one, and what to call them. */
const CLASSES: Readonly<
  Record<Exclude<HandlerKind, 'events'>, { name: string; bases: readonly (abstract new () => unknown)[] }>
> = {
  commands: {
    name: 'a command or a menu',
    bases: [Command, SubCommand, ContextMenuCommand, EntryPointCommand],
  },
  components: { name: 'a button, a select or a form', bases: [ComponentCommand, ModalCommand] },
};

const eventSchema = z.looseObject({
  data: z.looseObject({ name: z.string().min(1) }),
  run: z.custom<() => unknown>((run: unknown): boolean => typeof run === 'function'),
});

/** What is read of a module, which can also be one of Node's own form. */
const moduleSchema = z.looseObject({ default: z.unknown() }).partial();

/**
 * Says where the bot has its handlers: in the folders its Seyfert settings name, with the sources those are built from
 * in place of the built files.
 *
 * @returns The folders.
 */
export function handlerFolders(): HandlerFolders {
  const folder = (kind: HandlerKind): string => {
    const place = config.locations[kind];
    if (typeof place !== 'string') throw new Error(`seyfert.config.mjs names no folder for the ${kind}.`);
    return resolve(__dirname, '..', 'src', place);
  };
  return { commands: folder('commands'), components: folder('components'), events: folder('events') };
}

/** Whether a value is what Seyfert expects from a file of this kind. */
function isHandler(kind: HandlerKind, value: unknown): boolean {
  if (kind === 'events') return eventSchema.safeParse(value).success;
  return (
    typeof value === 'function' &&
    CLASSES[kind].bases.some((base: abstract new () => unknown): boolean => value.prototype instanceof base)
  );
}

/**
 * Makes what imports the files Seyfert finds in the bot's folders. Seyfert itself only warns about a file it can do
 * nothing with, and the bot then runs without it, so such a file is an error here.
 *
 * @param folders The folders.
 * @returns It.
 */
export function handlerLoader(folders: HandlerFolders): (path: string) => Promise<unknown> {
  return async (path: string): Promise<unknown> => {
    const kind = HANDLER_KINDS.find((candidate: HandlerKind): boolean => path.startsWith(folders[candidate] + sep));
    if (!kind) throw new Error(`${path} is in none of the bot's folders for handlers.`);
    const loaded: unknown = await import(path);
    const { default: handler, ...named } = moduleSchema.parse(loaded);
    const expected = kind === 'events' ? 'an event' : CLASSES[kind].name;
    if (handler !== undefined && !isHandler(kind, handler)) {
      throw new Error(`The default export of ${path} is not ${expected}.`);
    }
    // The index of a folder names what the other files export.
    const isIndex = /^index\.[cm]?[jt]s$/.test(basename(path));
    if (handler === undefined && !isIndex && Object.values(named).some((value) => isHandler(kind, value))) {
      throw new Error(`${path} exports ${expected}, but not as its default export, so Seyfert does not find it.`);
    }
    return loaded;
  };
}

/**
 * Loads what the files of one of the bot's folders export to Seyfert, without a bot.
 *
 * @param kind Which folder.
 * @param folders The folders; the bot's own when absent.
 * @returns What each file with a default export gives, also those in folders below.
 */
export async function handlersIn(kind: HandlerKind, folders: HandlerFolders = handlerFolders()): Promise<Handler[]> {
  const load = handlerLoader(folders);
  const files = readdirSync(folders[kind], { recursive: true, encoding: 'utf8' })
    .filter((file: string): boolean => /(?<!\.d)\.[cm]?[jt]s$/.test(file))
    .sort();
  const handlers: Handler[] = [];
  // One at a time: files that import each other may otherwise wait for each other.
  for (const file of files) {
    const path = join(folders[kind], file);
    const { default: handler } = moduleSchema.parse(await load(path));
    if (handler !== undefined) handlers.push({ path, handler });
  }
  return handlers;
}
