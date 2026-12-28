import {
  type AutocompleteInteraction,
  Command,
  type CommandContext,
  createStringOption,
  Declare,
  Middlewares,
  Options,
} from 'seyfert';
import { z } from 'zod';
import type { AnswerHooks } from '../answer';
import { answerAlone, catchUp, channelsToOffer, type DigestRequest, readableNow } from '../digest';
import { actorOf } from '../discord/actor';
import { displayName } from '../discord/record';
import { Refusal } from '../refusal';

/** The most values Discord offers while someone types, and the most characters of each. */
const MOST_CHOICES = 25;
const CHOICE_CHARS = 100;

/**
 * Offers the channels somebody can read. No middleware runs before this, so it asks itself what they may do: who may
 * not use the bot gets no answer here either.
 */
async function offerChannels(interaction: AutocompleteInteraction): Promise<void> {
  const { client, guildId, user, member } = interaction;
  const { access } = client.services;
  const actor = actorOf({ author: user, member });
  const channelId = interaction.channel?.id;
  if (!guildId || channelId === undefined || !access.can(actor, 'chat')) return;
  const request: DigestRequest = { guildId, channelId, asker: { ...actor, name: displayName(user) } };
  const offered = await channelsToOffer(client, interaction.getInput(), await readableNow(client, request));
  if (!access.can(actor, 'chat')) return;
  await interaction.respond(
    offered.slice(0, MOST_CHOICES).map(({ name, value }: { name: string; value: string }) => ({
      name: name.slice(0, CHOICE_CHARS).toWellFormed(),
      value,
    })),
  );
}

const options = {
  channel: createStringOption({
    description: 'Another channel, or everywhere for all that you can read',
    max_length: CHOICE_CHARS,
    autocomplete: offerChannels,
  }),
  since: createStringOption({
    description: 'Such as 3h, yesterday or monday; since you last wrote something when left out',
    max_length: CHOICE_CHARS,
  }),
};

/** Text of an option. One with nothing in it is left out. */
const optionSchema = z
  .string()
  .max(CHOICE_CHARS)
  .transform((text: string): string | undefined => text.trim() || undefined)
  .optional();
const inputSchema = z.object({ channel: optionSchema, since: optionSchema });

@Declare({
  name: 'catchup',
  description: 'Read in half a minute what you missed',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['needsChat'])
/** `/catchup`: sums up what was said while someone was away, for them alone. */
export default class CatchUpCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    await answerAlone(ctx, '/catchup', (request: DigestRequest, hooks: AnswerHooks) => {
      const { success, data } = inputSchema.safeParse(ctx.options);
      if (!success) throw new Refusal(`I take at most ${CHOICE_CHARS} characters for each option.`);
      return catchUp(ctx.client, request, data, hooks);
    });
  }
}
