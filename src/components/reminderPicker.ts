import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import type { Reminder } from '../models/reminder';
import { Refusal } from '../refusal';
import { changeMessage } from '../reminders/changedMessage';
import { listPages, REMINDER_PICKER } from '../reminders/listPages';
import type { PrivateAnswer } from '../reminders/privateAnswer';

const idSchema = z.string().regex(/^\d{1,15}$/).transform(Number).pipe(z.int().positive());
const chosenSchema = z.array(idSchema).min(1);

/** The menu as it stands in the message: what it still offers says which reminders the message shows. */
const rowsSchema = z.array(
  z.object({ components: z.array(z.object({ options: z.array(z.object({ value: idSchema })) })) }),
);
type Row = z.output<typeof rowsSchema>[number];
type Menu = Row['components'][number];
type Option = Menu['options'][number];

type ListMessage = ComponentContext<'StringSelect'>['interaction']['message'];

/** The numbers of the reminders a message shows; none when it has no menu that can be read. */
function shownIds({ components }: ListMessage): ReadonlySet<number> {
  const { data = [] } = rowsSchema.safeParse(
    components.map((row: ListMessage['components'][number]): unknown => row.toJSON()),
  );
  const menus = data.flatMap((row: Row): Menu[] => row.components);
  return new Set(menus.flatMap(({ options }: Menu): number[] => options.map(({ value }: Option): number => value)));
}

@Middlewares(['needsReminders'])
/** The menu under someone's list of reminders. It removes what they choose, and shows what is left. */
export default class ReminderPicker extends ComponentCommand {
  /** Only choices in menus come here. */
  componentType = 'StringSelect' as const;
  /** Which menu comes here. */
  override customId = REMINDER_PICKER;

  /**
   * @param ctx What was chosen.
   * @returns Once the reminders are removed and the message shows the others it had.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    const { reminders } = ctx.client.services;
    await changeMessage(ctx, actorOf(ctx), async (): Promise<PrivateAnswer> => {
      const chosen = chosenSchema.safeParse(ctx.interaction.values);
      if (!chosen.success) throw new Refusal('I could not read what you chose. Please open /remind list again.');
      const removed = await reminders.cancel(ctx.author.id, chosen.data);
      const shown = shownIds(ctx.interaction.message);
      const left = (await reminders.list(ctx.author.id)).filter(({ id }: Reminder): boolean => shown.has(id));
      if (!left.length) return { content: 'Removed. Nothing is left here.', components: [] };
      const [page] = listPages(left, `Removed ${removed.length}. Still set:`);
      return page;
    });
  }
}
