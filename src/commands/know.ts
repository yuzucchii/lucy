import {
  type AutocompleteInteraction,
  Command,
  type CommandContext,
  createBooleanOption,
  createStringOption,
  Declare,
  MessageFlags,
  Middlewares,
  Options,
  SubCommand,
} from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { askToRemove, editNoteForm, newNoteForm, notePickers } from '../discord/noteForm';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import { cleanTitle } from '../knowledge/noteDraft';
import { listText, noSuchNote, noteText } from '../knowledge/noteTexts';
import type { Permission } from '../models/accessEntry';
import type { KnowledgeNote } from '../models/knowledgeNote';
import { Refusal } from '../refusal';

/** The most values Discord offers while someone types, and the most characters of each. */
const MOST_CHOICES = 25;
const CHOICE_CHARS = 100;

const titleSchema = z.string();
const shareSchema = z.boolean().default(false);

/**
 * Offers the titles of the notes while someone types one. No middleware runs before this, so it asks itself what they
 * may do: who may not use the bot gets no answer here either.
 */
function offerTitles(permission: Permission): (interaction: AutocompleteInteraction) => Promise<void> {
  return async (interaction: AutocompleteInteraction): Promise<void> => {
    const { client, guildId, user, member } = interaction;
    const { access, knowledge } = client.services;
    const actor = actorOf({ author: user, member });
    if (!guildId || !access.can(actor, 'chat')) return;
    const notes = access.can(actor, permission) ? await knowledge.suggest(guildId, interaction.getInput()) : [];
    if (!access.can(actor, 'chat')) return;
    await interaction.respond(
      notes.slice(0, MOST_CHOICES).map(({ title }: KnowledgeNote): { name: string; value: string } => ({
        name: title,
        value: title,
      })),
    );
  };
}

function titleOption(description: string, permission: Permission) {
  return createStringOption({
    description,
    required: true,
    max_length: CHOICE_CHARS,
    autocomplete: offerTitles(permission),
  });
}

const share = createBooleanOption({ description: 'Show it to everyone here, not only to you' });
const listOptions = { share };
const showOptions = { title: titleOption('Which note', 'chat'), share };
const editOptions = { title: titleOption('Which note to change', 'knowledge') };
const removeOptions = { title: titleOption('Which note to remove', 'knowledge') };

/** Finds the note somebody named, or says which one they may have meant. */
async function named(ctx: CommandContext, guildId: string, typed: unknown): Promise<KnowledgeNote> {
  const { knowledge } = ctx.client.services;
  const title = titleSchema.parse(typed);
  const note = await knowledge.find(guildId, title);
  if (note) return note;
  const [likely] = await knowledge.suggest(guildId, title);
  throw new Refusal(noSuchNote(cleanTitle(title), likely));
}

/**
 * Runs a part of the command. What goes wrong is told to whoever ran it alone, and to nobody who may no longer use the
 * bot by then.
 */
async function guarded(ctx: CommandContext, work: (guildId: string) => Promise<void>): Promise<void> {
  if (!ctx.guildId) return;
  try {
    await work(ctx.guildId);
  } catch (error) {
    const content = explain(ctx.client.logger, error);
    if (!mayHear(ctx)) return;
    await ctx.editOrReply({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}

/** Whether whoever ran the command may still use the bot. The first look at the notes of a server can take a while. */
function mayHear(ctx: CommandContext): boolean {
  return ctx.client.services.access.can(actorOf(ctx), 'chat');
}

@Declare({ name: 'list', description: 'Which notes there are about this server' })
@Options(listOptions)
@Middlewares(['needsChat'])
class ListNotes extends SubCommand {
  override async run(ctx: CommandContext<typeof listOptions>): Promise<void> {
    await guarded(ctx, async (guildId: string): Promise<void> => {
      const flags = shareSchema.parse(ctx.options.share) ? undefined : MessageFlags.Ephemeral;
      const notes = await ctx.client.services.knowledge.list(guildId);
      if (!mayHear(ctx)) return;
      const parts = splitMessage(listText(notes));
      for (const [i, content] of parts.entries()) {
        // The menus come after the last title.
        const components = i === parts.length - 1 ? notePickers(notes) : [];
        const message = { content, components, flags, allowed_mentions: NO_MENTIONS };
        await (i ? ctx.followup(message) : ctx.editOrReply(message));
      }
    });
  }
}

@Declare({ name: 'show', description: 'Read a note' })
@Options(showOptions)
@Middlewares(['needsChat'])
class ShowNote extends SubCommand {
  override async run(ctx: CommandContext<typeof showOptions>): Promise<void> {
    await guarded(ctx, async (guildId: string): Promise<void> => {
      const flags = shareSchema.parse(ctx.options.share) ? undefined : MessageFlags.Ephemeral;
      const note = await named(ctx, guildId, ctx.options.title);
      if (!mayHear(ctx)) return;
      await ctx.editOrReply({ content: noteText(note), flags, allowed_mentions: NO_MENTIONS });
    });
  }
}

@Declare({ name: 'add', description: 'Teach the bot something about this server' })
@Middlewares(['needsKnowledge'])
class AddNote extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    await guarded(ctx, async (guildId: string): Promise<void> => {
      const { access, knowledge } = ctx.client.services;
      await knowledge.requireRoom(guildId);
      access.require(actorOf(ctx), 'knowledge');
      await ctx.modal(newNoteForm());
    });
  }
}

@Declare({ name: 'edit', description: 'Change a note' })
@Options(editOptions)
@Middlewares(['needsKnowledge'])
class EditNote extends SubCommand {
  override async run(ctx: CommandContext<typeof editOptions>): Promise<void> {
    await guarded(ctx, async (guildId: string): Promise<void> => {
      const note = await named(ctx, guildId, ctx.options.title);
      ctx.client.services.access.require(actorOf(ctx), 'knowledge');
      await ctx.modal(editNoteForm(note));
    });
  }
}

@Declare({ name: 'remove', description: 'Remove a note' })
@Options(removeOptions)
@Middlewares(['needsKnowledge'])
class RemoveNote extends SubCommand {
  override async run(ctx: CommandContext<typeof removeOptions>): Promise<void> {
    await guarded(ctx, async (guildId: string): Promise<void> => {
      const { access, knowledge } = ctx.client.services;
      const note = await named(ctx, guildId, ctx.options.title);
      const actor = actorOf(ctx);
      access.require(actor, 'knowledge');
      await ctx.editOrReply({ ...askToRemove(knowledge, actor, note), flags: MessageFlags.Ephemeral });
    });
  }
}

@Declare({
  name: 'know',
  description: 'What the bot was told about this server',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([ListNotes, ShowNote, AddNote, EditNote, RemoveNote])
/** `/know`: the server notes. Everyone who may use the bot reads them, people with the permission change them. */
export default class KnowCommand extends Command {}
