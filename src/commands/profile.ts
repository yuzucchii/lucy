import { Command, type CommandContext, Declare, MessageFlags, Options, SubCommand } from 'seyfert';
import { openChannelIds, readableChannelIds } from '../discord/channels';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import { type Detail } from '../profiles/detail';
import { visibleDetails } from '../profiles/visibility';
import type { ChannelInfo } from '../storage/messageStore';

/** Every answer of /profile is for the one it is about alone. */
async function tell(ctx: CommandContext, content: string): Promise<void> {
  const [first = '', ...rest] = splitMessage(content);
  await ctx.editOrReply({ content: first, allowed_mentions: NO_MENTIONS });
  for (const more of rest) {
    await ctx.followup({ content: more, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}

/** What a person is shown of their own profile: what was said where they can still read it. */
async function ownProfile(ctx: CommandContext, guildId: string): Promise<string> {
  const { client } = ctx;
  const { profiles, store } = client.services;
  const userId = ctx.author.id;
  if (await profiles.isOptedOut(userId)) {
    return 'Nothing is noted about you: you had your profile deleted, and none will be built again.';
  }
  const noted = await profiles.read(userId);
  const shown = visibleDetails(noted, {
    guildId,
    readable: new Set(
      await readableChannelIds(client, store, guildId, { id: userId, roleIds: ctx.member?.roles.keys ?? [] }),
    ),
    open: new Set(await openChannelIds(client, store, guildId)),
    channels: new Map((await store.channelsIn(guildId)).map((c: ChannelInfo): [string, ChannelInfo] => [c.id, c])),
  });
  if (!noted.length) return 'Nothing is noted about you.';
  const lines = shown.map(
    ({ category, text, date, channelId }: Detail): string => `- (${category}) ${text} (<#${channelId}>, ${date})`,
  );
  const hidden = noted.length - shown.length;
  return [
    lines.length && `What is noted about you:\n${lines.join('\n')}`,
    hidden && `Not shown here: ${hidden} from another server or from channels you cannot read now.`,
    'To delete all of it and have nothing noted from now on: /profile delete',
  ]
    .filter(Boolean)
    .join('\n');
}

@Declare({ name: 'view', description: 'Read what the bot has noted about you' })
class ViewProfile extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    const { guildId } = ctx;
    if (!guildId) return;
    await ctx.deferReply(true);
    try {
      const off = ctx.client.services.profilesOn
        ? ''
        : 'Profiles are switched off on this bot: nothing new is noted, and nothing noted is used.\n';
      await tell(ctx, `${off}${await ownProfile(ctx, guildId)}`);
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'delete', description: 'Delete what the bot has noted about you, for good' })
class DeleteProfile extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    await ctx.deferReply(true);
    try {
      await ctx.client.services.profiles.remove(ctx.author.id);
      await tell(
        ctx,
        'Your profile is deleted, and none will be built again. Your messages stay in the chat history the bot stores; deleting them in Discord removes them there too.',
      );
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({
  name: 'profile',
  description: 'What the bot has noted about you',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([ViewProfile, DeleteProfile])
/** `/profile`: anyone reads and deletes what is noted about themselves. */
export default class ProfileCommand extends Command {}
