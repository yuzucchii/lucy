import { AttachmentBuilder } from 'seyfert';
import type { TypedCommand } from '../malachite/gate';
import { NO_MENTIONS, type Reply } from './reply';
import { DISCORD_MESSAGE_LIMIT, splitMessage } from './split';

/** Output that would take more messages than this is attached as a file instead. */
export const OUTPUT_MESSAGES = 5;

/**
 * Shows a command that ran and what it printed, as a terminal would: in a code block over as many messages as it takes,
 * or as a file when that is too many or a code block cannot show it unchanged.
 *
 * @param ran The command and its output.
 * @returns The messages, in order.
 */
export function commandOutput({ command, result }: TypedCommand): Reply[] {
  // A command line with a backtick cannot stand in inline code; a long one is what was just typed.
  const shown = command.includes('`') || command.length > 200 ? 'mlc …' : command;
  const title = `\`${shown}\`${result.isError ? ' failed' : ''}`;
  if (!result.text.includes('```')) {
    const messages = splitMessage(`${title}\n\`\`\`\n${result.text}\n\`\`\``, DISCORD_MESSAGE_LIMIT);
    if (messages.length <= OUTPUT_MESSAGES) {
      return messages.map((content: string): Reply => ({ content, allowed_mentions: NO_MENTIONS }));
    }
  }
  return [
    {
      content: `${title}\nThe output is in the attached file.`,
      files: [new AttachmentBuilder().setName('output.txt').setFile('buffer', Buffer.from(result.text, 'utf8'))],
      allowed_mentions: NO_MENTIONS,
    },
  ];
}
