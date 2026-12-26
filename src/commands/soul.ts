import { Command, type CommandContext, Declare, MessageFlags, Middlewares, Options, SubCommand } from 'seyfert';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { soulForm } from '../discord/soulForm';
import { splitMessage } from '../discord/split';

/** Every answer of /soul is for the one who asked alone. */
async function tell(ctx: CommandContext, content: string): Promise<void> {
  await ctx.editOrReply({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
}

@Declare({ name: 'view', description: 'Read the personality' })
class ViewSoul extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      const { text, own } = await ctx.client.services.soul.view(ctx.author.id);
      const source = own ? '**SOUL.md**' : '**Starter personality** (there is no SOUL.md yet)';
      const [first = '', ...rest] = splitMessage(`${source}\n${text}`);
      await tell(ctx, first);
      for (const content of rest) {
        await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
      }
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
      await ctx.client.services.soul.reset(ctx.author.id);
      await tell(ctx, 'Reset. The starter personality is in use.');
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
@Options([ViewSoul, EditSoul, ResetSoul])
@Middlewares(['ownerOnly'])
/** `/soul`: the owner reads, writes and resets the personality. */
export default class SoulCommand extends Command {}
