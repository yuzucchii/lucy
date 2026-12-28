import {
  Command,
  type CommandContext,
  createStringOption,
  Declare,
  MessageFlags,
  Options,
  SubCommand,
} from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import { openChannelIds, readableChannelIds } from '../discord/channels';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import { deleteOwnData, readOwnData } from '../people/ownData';
import {
  DELETING,
  everythingDeleted,
  howToDelete,
  keptLines,
  NOT_FINISHED,
  NOTES_DELETED,
  STOPPED_DELETING,
} from '../people/ownDataTexts';
import type { Detail } from '../profiles/detail';
import { visibleDetails } from '../profiles/visibility';
import { Refusal } from '../refusal';
import type { ChannelInfo } from '../storage/messageStore';

/** What someone can have deleted. */
const DELETABLE = ['notes', 'everything'] as const;

/** One of {@link DELETABLE}. */
type Deletable = (typeof DELETABLE)[number];

/** How the menu of the option words it. */
const DELETABLE_NAMES: Readonly<Record<Deletable, string>> = {
  notes: 'notes: what I have noted about you',
  everything: 'everything: also your messages, reminders, time zone and counts. Cannot be undone!',
};

const deleteOptions = {
  what: createStringOption({
    description: 'Only the notes, unless you choose everything, which cannot be undone',
    choices: DELETABLE.map((value: Deletable): { name: string; value: Deletable } => ({
      name: DELETABLE_NAMES[value],
      value,
    })),
  }),
};

const deleteSchema = z.object({ what: z.enum(DELETABLE).default('notes') });

/** Every answer of /profile is for the one it is about alone. */
async function tell(ctx: CommandContext, content: string): Promise<void> {
  const [first = '', ...rest] = splitMessage(content);
  await ctx.editOrReply({ content: first, allowed_mentions: NO_MENTIONS });
  for (const more of rest) {
    await ctx.followup({ content: more, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
  }
}

/** What is noted about a person, as they are shown it: what was said where they can still read it. */
async function notedLines(ctx: CommandContext, guildId: string, noted: readonly Detail[]): Promise<string[]> {
  const { client } = ctx;
  const { profiles, store } = client.services;
  if (await profiles.isOptedOut(ctx.author.id)) {
    return ['Nothing is noted about you: you had your profile deleted, and none will be built again.'];
  }
  if (!noted.length) return ['Nothing is noted about you.'];
  const shown = visibleDetails(noted, {
    guildId,
    readable: new Set(await readableChannelIds(client, store, guildId, actorOf(ctx))),
    open: new Set(await openChannelIds(client, store, guildId)),
    channels: new Map((await store.channelsIn(guildId)).map((c: ChannelInfo): [string, ChannelInfo] => [c.id, c])),
  });
  const hidden = noted.length - shown.length;
  return [
    ...(shown.length ? ['What is noted about you:'] : []),
    ...shown.map(
      ({ category, text, date, channelId }: Detail): string => `- (${category}) ${text} (<#${channelId}>, ${date})`,
    ),
    ...(hidden ? [`Not shown here: ${hidden} from another server or from channels you cannot read now.`] : []),
  ];
}

/** Everything a person is shown about themselves. */
async function ownView(ctx: CommandContext, guildId: string): Promise<string> {
  const { services } = ctx.client;
  const { access, profiles, profilesOn } = services;
  const noted = await profiles.read(ctx.author.id);
  const kept = keptLines(
    await readOwnData(services, ctx.author.id, guildId),
    access.can(actorOf(ctx), 'reminders'),
  );
  return [
    ...(profilesOn
      ? []
      : ['Profiles are switched off on this bot: nothing new is noted, and nothing noted is used.']),
    ...(await notedLines(ctx, guildId, noted)),
    ...(kept.length ? ['', 'What else I keep about you:', ...kept] : []),
    ...(noted.length || kept.length ? ['', ...howToDelete(noted.length > 0, kept.length > 0)] : []),
  ].join('\n');
}

/**
 * Deletes everything that is a person's own and tells them. It counts as something the bot is busy with, so that the bot
 * waits when it is told to end until they know that it is not finished.
 */
async function deleteEverything(ctx: CommandContext): Promise<void> {
  const { logger, services } = ctx.client;
  const { signal, end } = services.running.begin(ctx.author.id);
  try {
    await tell(ctx, DELETING);
    const deleted = await deleteOwnData(services, ctx.author.id, signal);
    await tell(ctx, deleted.complete ? everythingDeleted(deleted) : STOPPED_DELETING);
  } catch (error) {
    await tell(ctx, `${explain(logger, error)} ${NOT_FINISHED}`);
  } finally {
    end();
  }
}

@Declare({ name: 'view', description: 'See what I keep about you' })
class ViewProfile extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    const { guildId } = ctx;
    if (!guildId) return;
    await ctx.deferReply(true);
    try {
      await tell(ctx, await ownView(ctx, guildId));
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({ name: 'delete', description: 'Delete what I have noted about you, or everything I keep about you, for good' })
@Options(deleteOptions)
class DeleteProfile extends SubCommand {
  override async run(ctx: CommandContext<typeof deleteOptions>): Promise<void> {
    await ctx.deferReply(true);
    try {
      const { success, data } = deleteSchema.safeParse(ctx.options);
      if (!success) throw new Refusal('I could not read that command. Please pick it from the list and try again.');
      if (data.what === 'everything') return await deleteEverything(ctx);
      await ctx.client.services.profiles.remove(ctx.author.id);
      await tell(ctx, NOTES_DELETED);
    } catch (error) {
      await tell(ctx, explain(ctx.client.logger, error));
    }
  }
}

@Declare({
  name: 'profile',
  description: 'What I keep about you',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([ViewProfile, DeleteProfile])
/** `/profile`: anyone sees what is kept about themselves and has it deleted. */
export default class ProfileCommand extends Command {}
