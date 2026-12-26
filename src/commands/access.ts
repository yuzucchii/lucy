import {
  Command,
  type CommandContext,
  createStringOption,
  createUserOption,
  Declare,
  MessageFlags,
  Middlewares,
  Options,
  SubCommand,
} from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import { type AllowedUser, grantableLevelSchema } from '../models/allowedUser';
import { Refusal } from '../refusal';

const userSchema = z.string('No user was given.').regex(/^\d{17,20}$/, 'That is not a Discord user.');

const addSchema = z.object({
  userId: userSchema,
  level: grantableLevelSchema,
});

const addOptions = {
  user: createUserOption({ description: 'Who', required: true }),
  level: createStringOption({
    description: 'What they may do',
    required: true,
    choices: [
      { name: 'member: chat only', value: 'member' },
      { name: 'admin: chat, Malachite status; agents too unless a Malachite agent answers you', value: 'admin' },
    ] as const,
  }),
};

const removeOptions = {
  user: createUserOption({ description: 'Who', required: true }),
};

/** Lets the bot's private channels follow a change of the list, and says where that did not happen. */
async function followInChannels(ctx: CommandContext): Promise<string> {
  const { agentChannels, lucy } = ctx.client.services;
  try {
    const outdated = [...(await lucy.secure()), ...(await agentChannels.secure())];
    if (!outdated.length) return '';
    const named = outdated.map((channelId: string): string => `<#${channelId}>`).join(' ');
    return `\nWho can see ${named} has not changed: that takes the Manage Roles permission. Give the bot that and run /init or /spawned again, or change the channels' permissions yourself.`;
  } catch (error) {
    return `\nWho can see the bot's private channels could not be changed: ${explain(ctx.client.logger, error)}`;
  }
}

/** Every answer of /access is for the one who asked alone. */
async function tell(ctx: CommandContext, content: string): Promise<void> {
  const [first = '', ...rest] = splitMessage(content);
  await ctx.editOrReply({ content: first, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  for (const more of rest) {
    await ctx.followup({ content: more, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}

function checked<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new Refusal(result.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
}

@Declare({ name: 'add', description: 'Allow someone to use the bot, or change their level' })
@Options(addOptions)
class AddAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof addOptions>): Promise<void> {
    const { access, gate } = ctx.client.services;
    try {
      const { userId, level } = checked(addSchema, { userId: ctx.options.user.id, level: ctx.options.level });
      await access.add(ctx.author.id, userId, level);
      // What they asked for at their old level is no longer waiting.
      gate.forget(userId);
      const channels = await followInChannels(ctx);
      await tell(ctx, `<@${userId}> is now ${level === 'admin' ? 'an admin' : 'a member'}.${channels}`);
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'remove', description: 'Stop someone from using the bot' })
@Options(removeOptions)
class RemoveAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof removeOptions>): Promise<void> {
    const { access, gate } = ctx.client.services;
    try {
      const userId = checked(userSchema, ctx.options.user.id);
      const removed = await access.remove(ctx.author.id, userId);
      gate.forget(userId);
      const channels = await followInChannels(ctx);
      const done = removed ? `<@${userId}> may no longer use the bot.` : `<@${userId}> was not on the list.`;
      await tell(ctx, `${done}${channels}`);
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'list', description: 'Who may use the bot' })
class ListAccess extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    try {
      const lines = ctx.client.services.access
        .list(ctx.author.id)
        .map(({ userId, level }: AllowedUser): string => `<@${userId}>: ${level}`);
      await tell(ctx, lines.join('\n') || 'Nobody but you. Add someone with /access add.');
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({
  name: 'access',
  description: 'Owner only: who may use the bot',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([AddAccess, RemoveAccess, ListAccess])
@Middlewares(['ownerOnly'])
/** `/access`: the owner decides who may use the bot, and how far. */
export default class AccessCommand extends Command {}
