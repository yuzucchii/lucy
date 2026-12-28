import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import type { AccessChange } from '../access';
import { type ControlUse, OUT_OF_DATE } from '../discord/accessControls';
import { useControl } from '../discord/accessPanel';
import type { AccessEntry } from '../models/accessEntry';
import { Refusal } from '../refusal';

/** What a button does to the entry that counts at that moment, which can be another than its panel shows. */
function pressed(entry: AccessEntry | undefined, { control }: ControlUse): AccessChange | 'remove' {
  const isBlocked = entry?.level === 'blocked';
  switch (control) {
    case 'block':
      if (isBlocked) throw new Refusal('They are blocked already.');
      // For good, also when what they had was to end: only the menu for the time gives a block an end.
      return { level: 'blocked' };
    case 'unblock':
      if (!isBlocked) throw new Refusal('They are not blocked any more.');
      return 'remove';
    case 'remove':
      if (isBlocked) throw new Refusal('They are blocked. Press Unblock if you want to lift that.');
      return 'remove';
    default:
      throw new Refusal(OUT_OF_DATE);
  }
}

@Middlewares(['ownerOnly'])
/** The buttons of an access panel: they block a person, lift that, or remove the entry. */
export default class AccessButtons extends ComponentCommand {
  /** Only presses of buttons come here. */
  componentType = 'Button' as const;
  /** Which buttons come here. */
  override customId = /^access:(?:block|unblock|remove):/;

  /**
   * @param ctx The pressed button.
   * @returns Once it counts and the panel shows it, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'Button'>): Promise<void> {
    await useControl(ctx, pressed);
  }
}
