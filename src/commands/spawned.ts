import { Command, type CommandContext, Declare, MessageFlags, Middlewares } from 'seyfert';
import type { SyncReport } from '../agentChannels';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';

/** What `/spawned` tells the owner it did. */
function summary({ channels, gone, leftOut, outdated }: SyncReport): string {
  const lines: string[] = [];
  if (channels.length) {
    lines.push('Write in an agent\'s channel to talk to it, no mention needed. Its replies show up there.');
    for (const { agent, channelId, created } of channels) {
      lines.push(`- <#${channelId}> @${agent}${created ? ' (new)' : ''}`);
    }
  } else if (!leftOut.length) {
    lines.push('None of the agents this bot started is in Malachite. Start one with /spawn.');
  }
  for (const { agent, reason } of leftOut) lines.push(`No channel for @${agent}: ${reason}.`);
  if (gone.length) lines.push(`Gone from Malachite, their channels are left as they are: ${gone.join(', ')}.`);
  if (outdated.length) {
    const named = outdated.map((channelId: string): string => `<#${channelId}>`).join(' ');
    lines.push(
      `Who can see ${named} is not right, and changing it takes the Manage Roles permission. Give the bot that and run /spawned again, or change the channel's permissions yourself.`,
    );
  }
  return lines.join('\n');
}

@Declare({
  name: 'spawned',
  description: 'Owner only: a channel for each agent the bot started',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['ownerOnly'])
/** `/spawned`: the owner gets a private channel per agent the bot started, to read and talk to it. */
export default class SpawnedCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext): Promise<void> {
    const { agentChannels } = ctx.client.services;
    // Making channels takes longer than Discord waits for an answer.
    await ctx.deferReply(true);
    let answer: string;
    try {
      const { guildId } = ctx;
      if (!guildId) return;
      answer = summary(await agentChannels.sync(ctx.author.id, guildId));
      // So that each agent's latest words are there at once.
      await agentChannels.relay();
    } catch (error) {
      answer = explain(ctx.client.logger, error);
    }
    const [first = '', ...rest] = splitMessage(answer);
    await ctx.editResponse({ content: first, allowed_mentions: NO_MENTIONS });
    for (const more of rest) {
      await ctx.followup({ content: more, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
