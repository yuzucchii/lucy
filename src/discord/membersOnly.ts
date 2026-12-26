import { createMiddleware } from 'seyfert';

/** The commands anyone may use: whoever the bot has notes about may read them and have them deleted. */
const OPEN_COMMANDS: ReadonlySet<string> = new Set(['profile view', 'profile delete']);

/**
 * Runs before every command, button and form. Whoever is not allowed to use the bot gets no response at all,
 * so a command added later is closed to them without doing anything.
 */
export const membersOnly = createMiddleware<void>(({ context, next, stop }) => {
  const open = context.isChat() && OPEN_COMMANDS.has(context.fullCommandName);
  if (open || context.client.services.access.has(context.author.id, 'member')) next();
  // No reason given: Seyfert then drops the interaction without answering it.
  else stop();
});

/** The middlewares the client registers, by the names it runs them under. */
export const middlewares = { membersOnly };

declare module 'seyfert' {
  interface SeyfertRegistry {
    middlewares: typeof middlewares;
  }
}
