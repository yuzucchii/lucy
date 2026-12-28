import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import type { AccessChange } from '../access';
import { chosenIn, dailyLimitSchema } from '../discord/accessControls';
import { copyOf, requireAllowed, useControl } from '../discord/accessPanel';
import type { AccessEntry } from '../models/accessEntry';

@Middlewares(['ownerOnly'])
/** The menu of an access panel for the most questions in a day. */
export default class AccessLimit extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menus come here. */
  override customId = /^access:limit:/;

  /**
   * @param ctx What was chosen.
   * @returns Once it counts and the panel shows it, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    await useControl(ctx, (entry: AccessEntry | undefined): AccessChange => {
      const limit = chosenIn(ctx, dailyLimitSchema);
      return { ...copyOf(requireAllowed(entry)), dailyQuestions: limit === 'none' ? null : Number(limit) };
    });
  }
}
