import { type CommandContext, createMiddleware, MessageFlags } from 'seyfert';
import type { Level } from '../access';
import { NO_MENTIONS } from './reply';

/** The commands anyone may use: whoever the bot has notes about may read them and have them deleted. */
const OPEN_COMMANDS: ReadonlySet<string> = new Set(['profile view', 'profile delete']);

/**
 * Runs before every command, button and form. Whoever is not allowed to use the bot gets no response at all,
 * so a command added later is closed to them without doing anything. The log names them, for the host who is not
 * answered because `DISCORD_OWNER_ID` is missing or someone else's.
 */
export const membersOnly = createMiddleware<void>(({ context, next, stop }) => {
  const open = context.isChat() && OPEN_COMMANDS.has(context.fullCommandName);
  if (open || context.client.services.access.has(context.author.id, 'member')) {
    next();
    return;
  }
  context.client.logger.warn(
    `Did not answer Discord user ${context.author.id}, who may not use this bot: they are not DISCORD_OWNER_ID and were not added with /access. Discord shows them "The application did not respond".`,
  );
  // No reason given: Seyfert then drops the interaction without answering it.
  stop();
});

/** Stops whoever is below a level, with the reason. It runs after {@link membersOnly}. */
function atLevel(needed: Level) {
  return createMiddleware<void>(({ context, next, stop }) => {
    const reason = context.client.services.access.refusal(context.author.id, needed);
    if (reason === undefined) next();
    else stop(reason);
  });
}

/** For what the owner and admins may do. */
export const adminsOnly = atLevel('admin');

/** For what only the owner may do. */
export const ownerOnly = atLevel('owner');

/** The middlewares the client registers, by the names commands, buttons and forms ask for them. */
export const middlewares = { membersOnly, adminsOnly, ownerOnly };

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
