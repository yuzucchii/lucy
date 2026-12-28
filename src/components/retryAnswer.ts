import { ComponentCommand, type ComponentContext, type Message, Middlewares, type UsingClient } from 'seyfert';
import { actorOf } from '../discord/actor';
import { isStillThere, messageToRetry, RETRY_BUTTON, tellPresser } from '../discord/answerButtons';
import { explain } from '../discord/explain';
import { isMissing } from '../discord/privateChannels';
import { answerIfAsked, replyInPlace } from '../events/messageCreate';
import { Refusal } from '../refusal';

/** Asks Discord for a message as it is now; undefined when it is gone. */
async function findMessage(client: UsingClient, channelId: string, id: string): Promise<Message | undefined> {
  try {
    return await client.messages.fetch(id, channelId, true);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

@Middlewares(['needsChat'])
/** The button under a failure that may be over. For whoever asked, it answers their message as if it were new. */
export default class RetryAnswer extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = RETRY_BUTTON;
  /** Who is having which message answered again, so that a second press of theirs does not ask twice. */
  private readonly underWay = new Set<string>();

  /**
   * @param ctx The pressed button.
   * @returns Once the message is answered in place of the failure, or whoever pressed was told why it is not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    await ctx.deferUpdate();
    const messageId = messageToRetry(ctx.customId);
    const press = `${ctx.author.id} ${messageId}`;
    if (messageId === undefined || this.underWay.has(press)) return;
    this.underWay.add(press);
    try {
      await this.again(ctx, messageId);
    } catch (error) {
      await tellPresser(ctx, explain(ctx.client.logger, error));
    } finally {
      this.underWay.delete(press);
    }
  }

  /**
   * Answers a message again, with those it was answered together with that are still there. Refuses anyone but its
   * writer, and what the bot does not answer any more.
   */
  private async again(ctx: ComponentContext<'Button'>, messageId: string): Promise<void> {
    const { client, guildId, channelId } = ctx;
    const actor = actorOf(ctx);
    const [message, isWaiting, ...others] = await Promise.all([
      findMessage(client, channelId, messageId),
      isStillThere(ctx),
      ...client.services.lucy.joined.before(messageId).map((id: string) => findMessage(client, channelId, id)),
    ]);
    // A press that was on its way while an earlier one was answered: what stands there is no failure any more.
    if (!guildId || !isWaiting || !client.services.access.can(actor, 'chat')) return;
    if (message && message.author.id !== ctx.author.id) {
      throw new Refusal('Only whoever asked can have me try again.');
    }
    if (message) {
      const messages = [...others.filter((other: Message | undefined): other is Message => other !== undefined), message];
      if (await answerIfAsked(client, { messages, guildId, actor, over: replyInPlace(ctx.message) })) return;
    }
    await ctx.editResponse({ components: [] });
    throw new Refusal(
      message
        ? 'That message does not ask me anything any more, so there is nothing to try again.'
        : 'The message that asked is gone, so I cannot try again. Ask me once more.',
    );
  }
}
