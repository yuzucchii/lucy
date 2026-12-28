import {
  ActionRow,
  Button,
  ButtonStyle,
  Label,
  Modal,
  StringSelectMenu,
  StringSelectOption,
  TextInput,
  TextInputStyle,
  type UsingClient,
} from 'seyfert';
import { z } from 'zod';
import type { Actor } from '../access';
import type { Knowledge, SaveQuestion, SaveRequest } from '../knowledge/knowledge';
import { cleanTitle, NOTE_LIMITS, type NoteDraft, type NoteVersion, versionOf } from '../knowledge/noteDraft';
import { removeQuestionText, savedText, saveQuestionText } from '../knowledge/noteTexts';
import type { KnowledgeNote } from '../models/knowledgeNote';
import { openChannelIds, rememberChannel } from './channels';
import { NO_MENTIONS, type Reply } from './reply';

/** Matches the custom ids of the forms in which a note is written. */
export const NOTE_FORM = /^note:(?:new|message|edit:.*)$/;
/** Matches the custom ids of the buttons under a question about a note. */
export const NOTE_BUTTON = /^note:(?:yes|no):/;
/** Matches the custom ids of the menus in which a note is chosen to be read. */
export const NOTE_PICKER = /^note:pick:\d$/;

/** The custom id of the form's field for the title. */
export const TITLE_FIELD = 'title';
/** The custom id of the form's field for the text. */
export const TEXT_FIELD = 'text';

/** How many characters of a message are proposed as the title. */
const PROPOSED_CHARS = 50;
/** The most a menu can offer. */
const PER_MENU = 25;

/** Where the text of a form comes from: it is a new note, a message, or a note that is edited. */
export type FormSource =
  | { readonly kind: 'new' }
  | { readonly kind: 'message' }
  | { readonly kind: 'edit'; readonly note: NoteVersion };

const formIdSchema = z.union([
  z.tuple([z.literal('note'), z.enum(['new', 'message'])]).transform(([, kind]): FormSource => ({ kind })),
  z
    .tuple([z.literal('note'), z.literal('edit'), z.coerce.number().int().positive(), z.string().min(1)])
    .transform(([, kind, id, print]): FormSource => ({ kind, note: { id, print } })),
]);

/**
 * Reads what a sent form was opened for.
 *
 * @param customId Its custom id.
 * @returns It, or undefined when the id is none of ours.
 */
export function readNoteForm(customId: string): FormSource | undefined {
  return formIdSchema.safeParse(customId.split(':')).data;
}

/** The form with its fields filled in. */
function form(customId: string, heading: string, { title, text }: NoteDraft, hint?: string): Modal {
  const titleInput = new TextInput()
    .setCustomId(TITLE_FIELD)
    .setStyle(TextInputStyle.Short)
    .setLength({ min: 1, max: NOTE_LIMITS.titleChars })
    .setRequired(true)
    .setPlaceholder('Wifi password');
  if (title) titleInput.setValue(title);
  const textInput = new TextInput()
    .setCustomId(TEXT_FIELD)
    .setStyle(TextInputStyle.Paragraph)
    .setLength({ min: 1, max: NOTE_LIMITS.textChars })
    .setRequired(true);
  if (text) textInput.setValue(text);
  const textLabel = new Label().setLabel('Text').setComponent(textInput);
  textLabel.setDescription(hint ?? 'Everyone who may use the bot can learn what stands here.');
  return new Modal()
    .setCustomId(customId)
    .setTitle(heading)
    .addComponents(
      new Label().setLabel('Title').setDescription('What people will ask about.').setComponent(titleInput),
      textLabel,
    );
}

/**
 * The form for a new note.
 *
 * @returns The form, empty.
 */
export function newNoteForm(): Modal {
  return form('note:new', 'New note', { title: '', text: '' });
}

/**
 * The form in which a note is changed.
 *
 * @param note The note.
 * @returns The form, with what the note says now.
 */
export function editNoteForm(note: KnowledgeNote): Modal {
  const { id, print } = versionOf(note);
  return form(`note:edit:${id}:${print}`, 'Edit note', note);
}

/**
 * What Discord shows as something else than it is written: people, roles, channels, commands, custom emoji and times. A
 * comma or the like right behind one belongs to it.
 */
const MARK = /<(?:@[!&]?\d+|#\d+|id:\w+|\/[^:>]+:\d+|a?:\w+:\d+|t:-?\d+(?::\w)?)>[,:;.!?]*/g;
/** An address that Discord shows without a preview of its page. The brackets are not part of it. */
const BRACKETED_LINK = /<(https?:\/\/[^\s<>]+)>/g;
/** What formats a text. */
const FORMATTING = /[*_~`|>#]+/g;

/** The first words of a text, without what formats them and without the marks of Discord. */
function proposedTitle(text: string): string {
  const [line = ''] = text
    .split('\n')
    // The marks and brackets go first, as a whole: they hold signs that also format.
    .map((one: string): string =>
      cleanTitle(one.replace(MARK, ' ').replace(BRACKETED_LINK, '$1').replace(FORMATTING, ' ')),
    )
    .filter(Boolean);
  if (line.length <= PROPOSED_CHARS) return line;
  const space = line.lastIndexOf(' ', PROPOSED_CHARS);
  // Half of an emoji is no character.
  return line.slice(0, space > 0 ? space : PROPOSED_CHARS).replace(/[\ud800-\udbff]$/, '');
}

/**
 * The form in which a message becomes a note.
 *
 * @param text What the message says.
 * @returns The form, with the text and its first words as the title.
 */
export function messageNoteForm(text: string): Modal {
  const most = NOTE_LIMITS.textChars;
  const start = text.trim().slice(0, most).replace(/[\ud800-\udbff]$/, '');
  const hint = text.trim().length > most ? 'The message is longer than a note can be: this is its start.' : undefined;
  return form('note:message', 'Save as note', { title: proposedTitle(text), text: start }, hint);
}

/**
 * Says whether every member of a server can read a channel.
 *
 * @param client The connected bot.
 * @param guildId The server.
 * @param channelId The channel.
 * @returns Whether they can. When that cannot be found out, the channel counts as closed.
 */
export async function isOpenChannel(client: UsingClient, guildId: string, channelId: string): Promise<boolean> {
  const { store } = client.services;
  try {
    await rememberChannel(client, store, guildId, channelId);
    return (await openChannelIds(client, store, guildId)).includes(channelId);
  } catch (error) {
    client.logger.warn(`Could not find out who can read channel ${channelId}:`, error);
    return false;
  }
}

/** A question with its two buttons. */
function asked(content: string, id: string, yes: string, style: ButtonStyle.Success | ButtonStyle.Danger): Reply {
  return {
    content,
    components: [
      new ActionRow<Button>().addComponents(
        new Button().setCustomId(`note:yes:${id}`).setLabel(yes).setStyle(style),
        new Button().setCustomId(`note:no:${id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      ),
    ],
    allowed_mentions: NO_MENTIONS,
  };
}

/** What the button says that answers a question with yes. */
const YES: Readonly<Record<SaveQuestion['kind'], string>> = {
  'closed-channel': 'Save anyway',
  removed: 'Save as new',
  changed: 'Replace',
  taken: 'Replace',
};

/**
 * Saves a note, or asks what has to be asked first.
 *
 * @param knowledge The server notes.
 * @param actor Who saves it.
 * @param guildId The server.
 * @param request The note, and what they have agreed to.
 * @returns What to tell them. Rejects as {@link Knowledge.save} does.
 */
export async function saveNote(
  knowledge: Knowledge,
  actor: Actor,
  guildId: string,
  request: SaveRequest,
): Promise<Reply> {
  const outcome = await knowledge.save(actor, guildId, request);
  if (outcome.kind === 'saved') {
    return { content: savedText(outcome.note, outcome.isNew), components: [], allowed_mentions: NO_MENTIONS };
  }
  const { question, again } = outcome;
  const id = knowledge.questions.ask(actor.id, { kind: 'save', guildId, request: again });
  const style = 'current' in question ? ButtonStyle.Danger : ButtonStyle.Success;
  return asked(saveQuestionText(question, again), id, YES[question.kind], style);
}

/**
 * Asks whether a note is to be removed.
 *
 * @param knowledge The server notes.
 * @param actor Who wants to remove it.
 * @param note The note.
 * @returns The question.
 */
export function askToRemove(knowledge: Knowledge, actor: Actor, note: KnowledgeNote): Reply {
  const { guildId, title } = note;
  const id = knowledge.questions.ask(actor.id, { kind: 'remove', guildId, title, note: versionOf(note) });
  return asked(removeQuestionText(note), id, 'Remove', ButtonStyle.Danger);
}

/**
 * The menus in which a note is chosen to be read.
 *
 * @param notes The notes, at most as many as a server may have.
 * @returns A row for each menu, because one menu does not hold them all.
 */
export function notePickers(notes: readonly KnowledgeNote[]): ActionRow<StringSelectMenu>[] {
  const rows: ActionRow<StringSelectMenu>[] = [];
  for (let start = 0; start < notes.length; start += PER_MENU) {
    const offered = notes.slice(start, start + PER_MENU);
    const range = notes.length > PER_MENU ? `: ${start + 1} to ${start + offered.length}` : '';
    const menu = new StringSelectMenu()
      .setCustomId(`note:pick:${rows.length}`)
      .setPlaceholder(`Read a note${range}`)
      .setOptions(
        offered.map(({ id, title }: KnowledgeNote): StringSelectOption =>
          new StringSelectOption().setLabel(title).setValue(String(id)),
        ),
      );
    rows.push(new ActionRow<StringSelectMenu>().setComponents([menu]));
  }
  return rows;
}
