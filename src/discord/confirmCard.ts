import { ActionRow, AttachmentBuilder, Button, ButtonStyle } from 'seyfert';
import { CLI_TOOL, readCliArguments } from '../malachite/cliTool';
import { formatCommand, quoted, visible } from '../malachite/commandLine';
import { type PreparedPush, PUSH_REMOTE, pushCommand } from '../malachite/push';
import { readShellArguments, SHELL_TOOL } from '../malachite/shell';
import type { HeldCall, ProposedCall } from '../malachite/toolLoop';
import { DISCORD_MESSAGE_LIMIT } from './split';
import { NO_MENTIONS, type Reply } from './reply';

/** Matches the custom ids of a card's buttons. */
export const CONFIRM_BUTTON = /^malachite:(confirm|cancel):/;

/** A message that asks for a confirmation: it has its buttons, and a file when its text cannot show all. */
export type Card = Required<Reply>;

const ONCE = 'The button works once, for whoever asked, for 5 minutes.';
const ASK_SPAWN = `Start a Malachite agent with exactly this task? ${ONCE}`;
const ASK_CALL = `Run this Malachite tool with exactly these arguments? ${ONCE}`;
const ASK_COMMAND = `Run exactly this command? ${ONCE}`;
const ASK_SHELL = `Run exactly this in the shell of the computer the bot runs on? ${ONCE}`;
/** How much of a commit id names it. */
const SHORT_ID = 12;

/** The confirm and cancel buttons for the proposal `id`. */
function buttons(id: string, confirm: string): ActionRow<Button>[] {
  return [
    new ActionRow<Button>().addComponents(
      new Button().setCustomId(`malachite:confirm:${id}`).setLabel(confirm).setStyle(ButtonStyle.Success),
      new Button().setCustomId(`malachite:cancel:${id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/**
 * `heading` with `text` in a code block, or as a file when a code block cannot show it unchanged.
 *
 * @param heading What stands above the text.
 * @param language The code block's language.
 * @param text What is shown.
 * @param fileName The file's name, when it is one.
 * @returns The message's text and files.
 */
export function shown(
  heading: string,
  language: string,
  text: string,
  fileName: string,
): Pick<Card, 'content' | 'files'> {
  const inline = `${heading}\n\`\`\`${language}\n${text}\n\`\`\``;
  if (inline.length <= DISCORD_MESSAGE_LIMIT && !text.includes('```')) return { content: inline, files: [] };
  return {
    content: `${heading}\nSee the attached ${fileName}.`,
    files: [new AttachmentBuilder().setName(fileName).setFile('buffer', Buffer.from(text, 'utf8'))],
  };
}

/**
 * Shows the task to be confirmed for a new agent.
 *
 * @param id What confirms the task.
 * @param task The task.
 * @returns The message.
 */
export function spawnCard(id: string, task: string): Card {
  return {
    ...shown(ASK_SPAWN, '', task, 'task.txt'),
    components: buttons(id, 'Spawn'),
    allowed_mentions: NO_MENTIONS,
  };
}

/**
 * Shows a tool call to be confirmed. A command of `mlc` is shown as its command line; a push with its command and
 * what it deletes.
 *
 * @param held What confirms the call, and what was prepared if it is a push.
 * @param call The tool and its arguments.
 * @returns The message.
 */
export function callCard(held: HeldCall, call: ProposedCall): Card {
  const question = held.push ? askedPush(held.push) : asked(call);
  return { ...question, components: buttons(held.id, 'Run'), allowed_mentions: NO_MENTIONS };
}

/** The question a card asks about a push. */
function askedPush(push: PreparedPush): Pick<Card, 'content' | 'files'> {
  const { project, branch, base, deletes } = push;
  const where = `\`${branch}\` of \`${PUSH_REMOTE}\``;
  const onto = base
    ? `goes on top of \`${base.slice(0, SHORT_ID)}\``
    : `starts the branch: \`${PUSH_REMOTE}\` has none of that name yet`;
  const count = deletes.length === 1 ? '1 file that is' : `${deletes.length} files that are`;
  const heading = [
    `Publish \`${project}\` to ${where}? One new commit with the exported files ${onto}.`,
    ...(deletes.length ? [`**This deletes ${count} there now**, listed below the command.`] : []),
    ONCE,
  ].join('\n');
  const listed = deletes.length ? ['', 'Deleted:', ...deletes.map(quoted)] : [];
  return shown(heading, '', [pushCommand(push), ...listed].join('\n'), 'push.txt');
}

/** The question a card asks about any other call. */
function asked(call: ProposedCall): Pick<Card, 'content' | 'files'> {
  const command = call.tool === CLI_TOOL ? readCliArguments(call.args) : undefined;
  if (command) return shown(ASK_COMMAND, '', formatCommand(command), 'command.txt');
  const line = call.tool === SHELL_TOOL ? readShellArguments(call.args) : undefined;
  if (line !== undefined) return shown(ASK_SHELL, 'sh', visible(line), 'command.sh');
  // Still the same JSON: what cannot be seen is written as an escape.
  const json = visible(JSON.stringify(call.args, null, 2));
  return shown(`${ASK_CALL}\nTool: \`${call.tool}\``, 'json', json, 'arguments.json');
}
