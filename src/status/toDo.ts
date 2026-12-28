import type { NeededPermission } from '../discord/invite';
import type { MalachiteState } from './malachiteState';
import type { Part } from './part';
import type { RoomState, ServerState } from './serverState';
import type { StatusReport } from './statusCheck';

const lists = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** What the parts are called when they could not be read. Malachite is not among them: it has a line of its own. */
const PARTS = {
  version: 'my version',
  today: 'what was used today',
  kept: 'what I keep',
  server: 'how I stand in this server',
} as const satisfies Partial<Record<keyof StatusReport, string>>;

function namesOf(permissions: readonly NeededPermission[]): string {
  return lists.format(permissions.map(({ name }: NeededPermission): string => name));
}

/** Whether something was asked and gave nothing. */
function isUnread(part: Part<unknown> | undefined): boolean {
  return part !== undefined && part.kind !== 'read';
}

/** What Malachite needs. One line, also when nothing of it answers: it is mended in one place. */
function forMalachite({ commandLine, tools }: MalachiteState): string[] {
  const silent = [
    ...(isUnread(commandLine) ? ['command line'] : []),
    ...(isUnread(tools) ? ['tools'] : []),
  ];
  if (!silent.length) return [];
  const isOne = silent.length === 1 && isUnread(commandLine);
  return [
    `Malachite's ${lists.format(silent)} ${isOne ? 'does' : 'do'} not answer. Start Malachite; if it runs already, \`npm run malachite:check\` shows what is wrong.`,
  ];
}

/** What the server needs: permissions, and private channels that only the right people see. */
function forServer({ missing, mayChangeRooms, lucy, agents }: ServerState): string[] {
  const lines: string[] = [];
  if (missing.length) {
    lines.push(`I lack ${namesOf(missing)}. Switch that on for my role in Server Settings, under Roles.`);
  }
  const first = mayChangeRooms ? '' : 'give my role Manage Roles, then ';
  const mend = (what: string): string => {
    const sentence = `${first}${what}`;
    return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
  };
  if (lucy && !lucy.isRight) {
    lines.push(`The wrong people see <#${lucy.channelId}>, or not all of the right ones. ${mend('run /init.')}`);
  }
  // /spawned puts right only the channels of agents that are still there, a new start all of them.
  if (agents.some(({ isRight }: RoomState): boolean => !isRight)) {
    lines.push(`The wrong people see agent channels, or not all of the right ones. ${mend('start me again.')}`);
  }
  return lines;
}

/** What this channel needs besides what the whole server lacks. */
function forHere({ here, server }: StatusReport): string[] {
  const known = server.kind === 'read' ? server.value.missing : [];
  const missing = here.missing.filter(
    ({ bit }: NeededPermission): boolean => !known.some((other: NeededPermission): boolean => other.bit === bit),
  );
  if (!missing.length) return [];
  return [`In this channel I lack ${namesOf(missing)}. Allow my role that in the channel's settings, under Permissions.`];
}

/**
 * Says what has to be done so that everything is all right.
 *
 * @param report How the bot stands.
 * @returns One line for each problem, with what mends it; none when nothing is to be done.
 */
export function toDo(report: StatusReport): string[] {
  const { malachite, server } = report;
  const unread = (['version', 'today', 'kept', 'server'] as const).filter((part): boolean => isUnread(report[part]));
  return [
    ...(server.kind === 'read' ? forServer(server.value) : []),
    ...forHere(report),
    ...(malachite ? forMalachite(malachite) : []),
    ...(unread.length
      ? [`I could not read ${lists.format(unread.map((part): string => PARTS[part]))}. My log says why.`]
      : []),
  ];
}
