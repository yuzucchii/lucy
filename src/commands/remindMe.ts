import {
  ApplicationCommandType,
  ContextMenuCommand,
  Declare,
  type MenuCommandContext,
  type MessageCommandInteraction,
  Middlewares,
} from 'seyfert';
import { reminderForm } from '../reminders/form';

@Declare({
  name: 'Remind me',
  type: ApplicationCommandType.Message,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsReminders'])
/** `Remind me` in the menu of a message: asks when, for a reminder that links to the message. */
export default class RemindMeMenu extends ContextMenuCommand {
  /**
   * @param ctx The menu that was used, with the message.
   * @returns Once the form is open.
   */
  override async run(ctx: MenuCommandContext<MessageCommandInteraction>): Promise<void> {
    await ctx.modal(reminderForm(ctx.target.id));
  }
}
