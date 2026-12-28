import { z } from 'zod';
import { askApplication } from '../discord/ownApplication';
import { plain, uncheckedReason, type WebRequest } from '../webAnswer';

/** Where an application's settings are. */
const PORTAL_URL = 'https://discord.com/developers/applications';
/** The flags of an application that may read messages: one is for bots in many servers, one for all others. */
const MESSAGE_CONTENT = (1n << 18n) | (1n << 19n);
/** The state of a team member who has accepted the invitation. */
const ACCEPTED = 2;

/** Accepts a Discord user id. */
export const userIdSchema = z.string().regex(/^\d{17,20}$/);

const userSchema = z.object({ id: userIdSchema, username: z.string(), global_name: z.string().nullish() });

const applicationSchema = z.object({
  id: userIdSchema,
  name: z.string(),
  bot_public: z.boolean(),
  interactions_endpoint_url: z.string().nullish(),
  // `flags_new` is the same as text, because the number has run out of bits.
  flags: z.int().nonnegative().optional(),
  flags_new: z.string().regex(/^\d+$/).optional(),
  owner: userSchema.nullish(),
  team: z
    .object({
      owner_user_id: userIdSchema,
      members: z.array(z.object({ membership_state: z.number(), user: userSchema })),
    })
    .nullish(),
});

/** Someone the application belongs to. */
export interface ApplicationOwner {
  /** Their Discord user id. */
  id: string;
  /** Their name, fit to be written to a terminal. */
  name: string;
}

/** Something the bot needs that is not so yet. */
export interface OpenPoint {
  /** What is wrong, in a sentence. */
  problem: string;
  /** Where to click to put it right. */
  fix: string;
}

/** What Discord says about the bot's application. */
export interface DiscordApplication {
  /** Its id. */
  id: string;
  /** Its name, fit to be written to a terminal. */
  name: string;
  /** Its owner; for a team its members, the team's owner first. */
  owners: readonly ApplicationOwner[];
  /** What has to change before the bot can work. */
  openPoints: readonly OpenPoint[];
}

/** What came of asking Discord about a token. */
export type ApplicationCheck =
  | { kind: 'found'; application: DiscordApplication }
  | { kind: 'rejected' }
  | { kind: 'unchecked'; reason: string };

function ownersOf({ owner, team }: z.infer<typeof applicationSchema>): ApplicationOwner[] {
  type User = z.infer<typeof userSchema>;
  type Member = { membership_state: number; user: User };
  // For a team, `owner` is an account that stands for the team and that nobody can sign in to.
  const users = team
    ? team.members
        .filter((member: Member): boolean => member.membership_state === ACCEPTED)
        .map((member: Member): User => member.user)
        .sort((a: User, b: User): number => Number(b.id === team.owner_user_id) - Number(a.id === team.owner_user_id))
    : owner
      ? [owner]
      : [];
  return users.map(({ id, username, global_name: shown }: User): ApplicationOwner => ({
    id,
    name: plain(shown ? `${shown} (${username})` : username),
  }));
}

function openPointsOf(application: z.infer<typeof applicationSchema>): OpenPoint[] {
  const { id, flags = 0, flags_new: allFlags = String(flags) } = application;
  const page = (name: string): string => `${PORTAL_URL}/${id}/${name}`;
  const points: (OpenPoint | false)[] = [
    application.bot_public && {
      problem: 'The application is public, so anyone could add the bot to their server.',
      fix: `Open ${page('installation')}, set "Install Link" to "None" and save. Then open ${page('bot')}, turn off "Public Bot" and save.`,
    },
    Boolean(application.interactions_endpoint_url) && {
      problem: 'The application has an "Interactions Endpoint URL", so no slash command would reach the bot.',
      fix: `Open ${page('information')}, empty "Interactions Endpoint URL" and save.`,
    },
    (BigInt(allFlags) & MESSAGE_CONTENT) === 0n && {
      problem: 'The "Message Content Intent" is off, and Discord does not let the bot connect without it.',
      fix: `Open ${page('bot')}, turn on "Message Content Intent" under "Privileged Gateway Intents" and save.`,
    },
  ];
  return points.filter((point: OpenPoint | false): point is OpenPoint => point !== false);
}

/**
 * Puts what has to change into lines.
 *
 * @param application The application.
 * @returns Two lines for each point: what is wrong, and where to click.
 */
export function openPointLines({ openPoints }: DiscordApplication): string[] {
  return openPoints.flatMap(({ problem, fix }: OpenPoint): string[] => [`- ${problem}`, `  ${fix}`]);
}

/**
 * Asks Discord which application a token belongs to and what about it has to change.
 *
 * @param token The bot's token.
 * @param request How Discord is asked.
 * @param stopped Ends the request early.
 * @returns The application, or that Discord rejects the token, or why that could not be found out.
 */
export async function checkApplication(
  token: string,
  request: WebRequest,
  stopped?: AbortSignal,
): Promise<ApplicationCheck> {
  const answer = await askApplication(token, request, stopped);
  if (answer.status === 401) return { kind: 'rejected' };
  const read = answer.status === 200 ? applicationSchema.safeParse(answer.body) : undefined;
  if (!read?.success) return { kind: 'unchecked', reason: uncheckedReason('Discord', answer) };
  const { id, name } = read.data;
  return {
    kind: 'found',
    application: { id, name: plain(name), owners: ownersOf(read.data), openPoints: openPointsOf(read.data) },
  };
}
