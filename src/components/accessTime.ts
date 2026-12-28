import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import type { AccessChange } from '../access';
import { chosenIn, type ControlUse } from '../discord/accessControls';
import { copyOf, requireEntry, useControl } from '../discord/accessPanel';
import { durationSchema, endOf } from '../discord/accessTexts';
import type { AccessEntry } from '../models/accessEntry';
import { Refusal } from '../refusal';

/**
 * The entry that is to end. It has to be of the kind the panel showed: what was chosen for somebody's access would
 * otherwise put an end to the block that has taken its place, and the other way round.
 */
function entryMeant(entry: AccessEntry | undefined, { shown }: ControlUse): AccessEntry {
  const found = requireEntry(entry);
  const isBlocked = found.level === 'blocked';
  if (isBlocked === (shown === 'blocked')) return found;
  throw new Refusal(
    isBlocked
      ? 'They are blocked. Choose again if the block is to end then.'
      : 'They are not blocked any more. Choose again if their access is to end then.',
  );
}

@Middlewares(['ownerOnly'])
/** The menu of an access panel for how long an entry holds, a block included. */
export default class AccessTime extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menus come here. */
  override customId = /^access:time:/;

  /**
   * @param ctx What was chosen.
   * @returns Once it counts and the panel shows it, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    await useControl(ctx, (entry: AccessEntry | undefined, use: ControlUse): AccessChange => {
      const duration = chosenIn(ctx, durationSchema);
      return { ...copyOf(entryMeant(entry, use)), expiresAt: endOf(duration, ctx.client.services.now()) };
    });
  }
}
