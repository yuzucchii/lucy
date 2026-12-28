import { Command, type CommandContext, Declare, MessageFlags, Middlewares, Options, SubCommand } from 'seyfert';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { changedCard, pickerCard, type SoulCard } from '../discord/soulCards';
import { soulForm } from '../discord/soulForm';
import { splitMessage } from '../discord/split';
import type { SoulFile } from '../soul';

/** Every answer of /soul is for the one who asked alone. */
async function tell(ctx: CommandContext, content: string): Promise<void> {
  await ctx.editOrReply({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
}

/** Answers with a menu or buttons. */
async function show(ctx: CommandContext, card: SoulCard): Promise<void> {
  await ctx.editOrReply({ ...card, flags: MessageFlags.Ephemeral });
}

/** Says where the personality in use comes from. */
function sourceOf({ own, character }: SoulFile): string {
  if (!own) return '**Starter personality** (there is no SOUL.md yet)';
  return character === undefined ? '**SOUL.md**' : `**${character}** (in SOUL.md, word for word)`;
}

@Declare({ name: 'view', description: 'Read the personality' })
class ViewSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      const soul = await ctx.client.services.soul.view(ctx.author.id);
      const [first = '', ...rest] = splitMessage(`${sourceOf(soul)}\n${soul.text}`);
      await tell(ctx, first);
      for (const content of rest) {
        await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      }
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'presets', description: 'Choose a ready-made character' })
class ChooseSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    const { soul } = ctx.client.services;
    try {
      await show(ctx, pickerCard(await soul.characters(ctx.author.id), await soul.view(ctx.author.id)));
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'edit', description: 'Write the personality in a form' })
class EditSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      const form = soulForm(await ctx.client.services.soul.editable(ctx.author.id));
      // Only an interaction can open a form. The bot has no text commands, so there always is one.
      if (!ctx.interaction) throw new Error('/soul edit was run without an interaction.');
      await ctx.interaction.modal(form);
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'reset', description: 'Go back to the starter personality' })
class ResetSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      await show(ctx, changedCard('Reset.', await ctx.client.services.soul.reset(ctx.author.id)));
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'undo', description: 'Bring back the personality from before the last change' })
class UndoSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      await show(ctx, changedCard('Undone.', await ctx.client.services.soul.undo(ctx.author.id)));
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({
  name: 'soul',
  description: "Owner only: the bot's personality",
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([ViewSoul, ChooseSoul, EditSoul, ResetSoul, UndoSoul])
@Middlewares(['ownerOnly'])
/** `/soul`: the owner reads, chooses, writes and resets the personality, and takes a change back. */
export default class SoulCommand extends Command {}
