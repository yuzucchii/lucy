import { type AnyContext, ChannelType, type ComponentContext, type UsingClient } from 'seyfert';
import type { Actor } from '../access';
import { readReminderButton } from '../reminders/buttonId';
import { isMissing } from './privateChannels';

/** What Discord says of whoever wrote a message, ran a command, pressed a button or sent a form. */
export interface ActorSource {
  /** The Discord user. */
  readonly author: { readonly id: string };
  /** Who they are in the server; absent in a direct message. */
  readonly member?: { readonly roles: { readonly keys: readonly string[] } } | undefined;
}

/**
 * Says who does something. It is read from what Discord sends with the event itself, so the roles are those of that
 * moment, and nothing anybody typed is in it.
 *
 * @param source The message or the context of the command, button or form.
 * @returns The person and the roles they have there; none in a direct message.
 */
export function actorOf({ author, member }: ActorSource): Actor {
  return { id: author.id, roleIds: member?.roles.keys ?? [] };
}

/**
 * Asks Discord who someone is in a server at this moment.
 *
 * @param client Discord.
 * @param guildId The server.
 * @param userId The person.
 * @returns The person and the roles they have there, or undefined when they are not in it.
 */
export async function actorIn(
  client: Pick<UsingClient, 'members'>,
  guildId: string,
  userId: string,
): Promise<Actor | undefined> {
  try {
    // Asked of Discord itself: what the bot remembers may be from before the person left or lost a role.
    const member = await client.members.fetch(guildId, userId, true);
    return actorOf({ author: { id: userId }, member });
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Says whether a button or menu is in a direct message.
 *
 * @param context The button or menu.
 * @returns Whether it is: Discord names no server then, and the channel is of the kind for direct messages. Either says so.
 */
export function isDirect({ guildId, interaction }: Pick<ComponentContext, 'guildId' | 'interaction'>): boolean {
  return !guildId || interaction.channel.type === ChannelType.DM;
}

/** Who pressed a button that is being dealt with, so that all who ask it of one press ask Discord once. */
const pressing = new WeakMap<object, Promise<Actor>>();

/** Looks up who pressed a reminder's button in a direct message, in the server the reminder was made in. */
async function lookUp(context: AnyContext, guildId: string): Promise<Actor> {
  const withoutRoles = actorOf(context);
  try {
    return (await actorIn(context.client, guildId, context.author.id)) ?? withoutRoles;
  } catch (error) {
    // Without roles they may do what their own entry allows, which is never more than they may.
    context.client.logger.warn(`Could not look up the roles of Discord user ${context.author.id}:`, error);
    return withoutRoles;
  }
}

/**
 * Says who uses a command, button or form, also where Discord does not say which roles they have. That is a direct
 * message, and it matters for the buttons under a reminder alone: whoever has their access from a role gets reminders
 * there and could press nothing. Everything else in a direct message is done without any role.
 *
 * @param context The command, button or form.
 * @returns The person and their roles. It never rejects: roles that cannot be looked up are left out.
 */
export function actorFor(context: AnyContext): Promise<Actor> {
  const button = context.isComponent() && isDirect(context) ? readReminderButton(context.customId) : undefined;
  if (!button) return Promise.resolve(actorOf(context));
  let actor = pressing.get(context);
  if (!actor) pressing.set(context, (actor = lookUp(context, button.guildId)));
  return actor;
}
