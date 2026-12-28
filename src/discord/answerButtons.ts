import { ActionRow, Button, ButtonStyle, type ComponentContext, MessageFlags } from 'seyfert';
import { z } from 'zod';
import { actorOf } from './actor';
import { isMissing } from './privateChannels';
import { NO_MENTIONS, type Reply } from './reply';

/** Matches the custom ids of the buttons that stop an answer. */
export const STOP_BUTTON = /^answer:stop:/;

/** Matches the custom ids of the buttons that ask again after a failure. */
export const RETRY_BUTTON = /^answer:retry:/;

/** The parts of a Stop button's custom id: what it belongs to, what it does, and the answer it stops. */
const stopSchema = z.tuple([z.literal('answer'), z.literal('stop'), z.uuid()]);

/** The parts of a Try again button's custom id: what it belongs to, what it does, and the message that asked. */
const retrySchema = z.tuple([z.literal('answer'), z.literal('retry'), z.string().regex(/^\d{1,20}$/)]);

/** A row of buttons, as Discord gives it. */
const rowSchema = z.object({ components: z.array(z.object({ custom_id: z.string().optional() })) });

function row(button: Button): NonNullable<Reply['components']> {
  return [new ActionRow<Button>().addComponents(button)];
}

/**
 * Makes the button that stands under an answer while it is written.
 *
 * @param answerId What names the answer among those that are running.
 * @returns The components of the message.
 */
export function stopButton(answerId: string): NonNullable<Reply['components']> {
  const button = new Button().setCustomId(`answer:stop:${answerId}`).setLabel('Stop').setStyle(ButtonStyle.Secondary);
  return row(button);
}

/**
 * Makes the button under a failure that may be over when the same is asked again.
 *
 * @param messageId The message that asked.
 * @returns The components of the message.
 */
export function retryButton(messageId: string): NonNullable<Reply['components']> {
  const button = new Button()
    .setCustomId(`answer:retry:${messageId}`)
    .setLabel('Try again')
    .setStyle(ButtonStyle.Primary);
  return row(button);
}

/**
 * Reads which answer a Stop button is for.
 *
 * @param customId The custom id of the pressed button.
 * @returns What names the answer, or undefined when the button names none.
 */
export function answerToStop(customId: string): string | undefined {
  return stopSchema.safeParse(customId.split(':')).data?.[2];
}

/**
 * Reads which message a Try again button is for.
 *
 * @param customId The custom id of the pressed button.
 * @returns The id of the message that asked, or undefined when the button names none.
 */
export function messageToRetry(customId: string): string | undefined {
  return retrySchema.safeParse(customId.split(':')).data?.[2];
}

/**
 * Says whether a pressed button still stands on its message. By the time a press is dealt with, the message can say
 * something else, with other buttons.
 *
 * @param ctx The press, acknowledged with `deferUpdate`.
 * @returns Whether it does; not when the message is gone.
 */
export async function isStillThere(
  ctx: Pick<ComponentContext<'Button'>, 'customId' | 'fetchResponse'>,
): Promise<boolean> {
  try {
    const { components } = await ctx.fetchResponse();
    return components.some((component: (typeof components)[number]): boolean => {
      const { data } = rowSchema.safeParse(component.toJSON());
      return data?.components.some(({ custom_id: id }: { custom_id?: string }): boolean => id === ctx.customId) ?? false;
    });
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/**
 * Says something to whoever pressed a button, and to nobody else. Who may no longer use the bot by then is told
 * nothing.
 *
 * @param ctx The press, acknowledged with `deferUpdate`.
 * @param content What to say.
 * @returns Once it is said.
 */
export async function tellPresser(ctx: ComponentContext<'Button'>, content: string): Promise<void> {
  if (!ctx.client.services.access.can(actorOf(ctx), 'chat')) return;
  await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
}
