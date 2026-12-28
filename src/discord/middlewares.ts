import { type CommandContext, createMiddleware, MessageFlags } from 'seyfert';
import type { Permission } from '../models/accessEntry';
import { actorFor } from './actor';
import { NO_MENTIONS } from './reply';

/** The commands anyone may use: whoever the bot has notes about may read them and have them deleted. */
export const OPEN_COMMANDS: ReadonlySet<string> = new Set(['profile view', 'profile delete']);

/**
 * Runs before every command, button and form. Whoever is not allowed to use the bot gets no response at all,
 * so a command added later is closed to them without doing anything. The log names them, for the host who is not
 * answered because `DISCORD_OWNER_ID` is missing or someone else's.
 */
export const membersOnly = createMiddleware<void>(async ({ context, next, stop }) => {
  const open = context.isChat() && OPEN_COMMANDS.has(context.fullCommandName);
  if (open || context.client.services.access.can(await actorFor(context), 'chat')) {
    next();
    return;
  }
  context.client.logger.warn(
    `Did not answer Discord user ${context.author.id}, who may not use this bot: they are not DISCORD_OWNER_ID, and nothing in /access allows them or a role of theirs. Discord shows them "The application did not respond".`,
  );
  // No reason given: Seyfert then drops the interaction without answering it.
  stop();
});

/** Stops whoever lacks a permission, with the reason. It runs after {@link membersOnly}. */
function needs(permission: Permission) {
  return createMiddleware<void>(async ({ context, next, stop }) => {
    const reason = context.client.services.access.refusal(await actorFor(context), permission);
    if (reason === undefined) next();
    else stop(reason);
  });
}

/** For what everyone may do who may use the bot. */
export const needsChat = needs('chat');

/** For reminders. */
export const needsReminders = needs('reminders');

/** For changing what the bot knows about the server. */
export const needsKnowledge = needs('knowledge');

/** For looking at what the Malachite agents do. */
export const needsStatus = needs('status');

/** For starting Malachite agents and giving them work. */
export const needsAgents = needs('agents');

/** For what only the owner may do. */
export const ownerOnly = createMiddleware<void>(({ context, next, stop }) => {
  const reason = context.client.services.access.ownerRefusal(context.author.id);
  if (reason === undefined) next();
  else stop(reason);
});

/** The middlewares the client registers, by the names commands, menus, buttons and forms ask for them. */
export const middlewares = {
  membersOnly,
  needsChat,
  needsReminders,
  needsKnowledge,
  needsStatus,
  needsAgents,
  ownerOnly,
};

/**
 * Answers whoever a middleware stopped with a reason. Only they see it.
 *
 * @param context The command, button or form.
 * @param reason What the middleware said.
 * @returns Once it is sent.
 */
export async function tellRefusal(context: Pick<CommandContext, 'write'>, reason: string): Promise<void> {
  await context.write({ content: reason, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
}

declare module 'seyfert' {
  interface SeyfertRegistry {
    middlewares: typeof middlewares;
  }
}
