import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { actorFor, isDirect } from '../discord/actor';
import { Refusal } from '../refusal';
import { readReminderButton, REMINDER_BUTTON, type ReminderChoice } from '../reminders/buttonId';
import { changeMessage } from '../reminders/changedMessage';
import { type DueItem, readDueMessage } from '../reminders/dueMessage';
import type { PrivateAnswer } from '../reminders/privateAnswer';
import type { ReminderWish } from '../reminders/reminders';
import { assumedZoneLine, shownTime } from '../reminders/texts';

/** Until when each choice puts a reminder off. */
const UNTIL: Readonly<Record<Exclude<ReminderChoice, 'done'>, string>> = {
  '10m': 'in 10 minutes',
  '1h': 'in 1 hour',
  tomorrow: 'tomorrow 9:00',
};

/** So many messages are remembered whose buttons were pressed. More are never pressed twice at the same time. */
const REMEMBERED = 500;

const GONE = 'This button does nothing any more. Set a new reminder with /remind me.';

@Middlewares(['needsReminders'])
/** The buttons under a reminder that has come. They work for its person alone, also after a restart. */
export default class ReminderDue extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = REMINDER_BUTTON;

  /**
   * What each message says after its first press, so that a second press that was under way already does nothing more.
   * Later ones do not come: the message has no buttons then.
   */
  private readonly pressed = new Map<string, Promise<string>>();

  /**
   * @param ctx The pressed button.
   * @returns Once the message says what was chosen and has no buttons, or the person was told why not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    await changeMessage(ctx, await actorFor(ctx), async (): Promise<PrivateAnswer> => ({
      content: await this.choose(ctx),
      components: [],
    }));
  }

  /** Does what the button says, once for each message, and gives the message's new text. */
  private choose(ctx: ComponentContext<'Button'>): Promise<string> {
    const { message } = ctx.interaction;
    const button = readReminderButton(ctx.customId);
    if (!button) throw new Refusal(GONE);
    if (button.userId !== ctx.author.id) {
      throw new Refusal('That reminder is somebody else’s. Set your own with /remind me.');
    }
    const direct = isDirect(ctx);
    const items = readDueMessage(message.content, button.userId, direct);
    // Only what the bot itself wrote says what a reminder was about, and only while the button is under it.
    if (message.author.id !== ctx.client.botId || !message.components.length || !items.length) throw new Refusal(GONE);

    const before = this.pressed.get(message.id);
    if (before) return before;
    const guildId = ctx.guildId ?? button.guildId;
    const wishes = items.map(({ text, about }: DueItem): ReminderWish => {
      // In a server it comes back where the button is. A text can end like a link to another channel, in which its
      // person may not write; directly the channel is for the link alone.
      const channelId = direct ? (about?.channelId ?? button.channelId) : ctx.channelId;
      const messageId = about?.channelId === channelId ? about.messageId : null;
      return { text, guildId, channelId, messageId, private: direct };
    });
    const outcome = this.outcome(ctx, button.choice, wishes).then((line: string): string => `${message.content}\n${line}`);
    this.pressed.set(message.id, outcome);
    // What failed may be tried again.
    outcome.catch((): boolean => this.pressed.delete(message.id));
    const [oldest] = this.pressed.keys();
    if (this.pressed.size > REMEMBERED && oldest !== undefined) this.pressed.delete(oldest);
    return outcome;
  }

  /** Does what was chosen and says so in small print. */
  private async outcome(
    ctx: ComponentContext<'Button'>,
    choice: ReminderChoice,
    wishes: readonly ReminderWish[],
  ): Promise<string> {
    if (choice === 'done') return '-# ✅ Done.';
    const { at, assumedZone } = await ctx.client.services.reminders.putOff(ctx.author.id, wishes, UNTIL[choice]);
    const line = `-# Put off until ${shownTime(at)}.`;
    return assumedZone === undefined ? line : `${line}\n${assumedZoneLine(assumedZone)}`;
  }
}
