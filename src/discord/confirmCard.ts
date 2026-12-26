import { ActionRow, AttachmentBuilder, Button, ButtonStyle } from 'seyfert';
import { CLI_TOOL, readCliArguments } from '../malachite/cliTool';
import { formatCommand, visible } from '../malachite/commandLine';
import { PUSH_TOOL, pushCommands, readPushArguments } from '../malachite/push';
import type { ProposedCall } from '../malachite/toolLoop';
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
const ASK_PUSH = `Publish this project? Exactly these commands run. ${ONCE}`;

/** The confirm and cancel buttons for the proposal `id`. */
function buttons(id: string, confirm: string): ActionRow<Button>[] {
  return [
    new ActionRow<Button>().addComponents(
      new Button().setCustomId(`malachite:confirm:${id}`).setLabel(confirm).setStyle(ButtonStyle.Success),
      new Button().setCustomId(`malachite:cancel:${id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** `heading` with `text` in a code block, or as a file when a code block cannot show it unchanged. */
function shown(heading: string, language: string, text: string, fileName: string): Pick<Card, 'content' | 'files'> {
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
 * Shows a tool call to be confirmed. A command of `mlc` and a push are shown as their command lines.
 *
 * @param id What confirms the call.
 * @param call The tool and its arguments.
 * @returns The message.
 */
export function callCard(id: string, call: ProposedCall): Card {
  return { ...asked(call), components: buttons(id, 'Run'), allowed_mentions: NO_MENTIONS };
}

/** The question a card asks about a call. */
function asked(call: ProposedCall): Pick<Card, 'content' | 'files'> {
  const command = call.tool === CLI_TOOL ? readCliArguments(call.args) : undefined;
  if (command) return shown(ASK_COMMAND, '', formatCommand(command), 'command.txt');
  const push = call.tool === PUSH_TOOL ? readPushArguments(call.args) : undefined;
  if (push) return shown(ASK_PUSH, '', pushCommands(push), 'commands.txt');
  // Still the same JSON: what cannot be seen is written as an escape.
  const json = visible(JSON.stringify(call.args, null, 2));
  return shown(`${ASK_CALL}\nTool: \`${call.tool}\``, 'json', json, 'arguments.json');
}
