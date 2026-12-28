import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { type AccessChange, permissionsOf } from '../access';
import { chosenIn, type ControlUse } from '../discord/accessControls';
import { copyOf, requireAllowed, useControl } from '../discord/accessPanel';
import { type AccessEntry, type GrantableLevel, grantableLevelSchema, type Permission } from '../models/accessEntry';
import { Refusal } from '../refusal';

/**
 * Gives an entry another level. Single permissions that were added or taken away stay so, but for those that the new
 * level has or lacks by itself: nobody who is made a member keeps what they were given as one before they were an admin.
 */
function withLevel(entry: AccessEntry | undefined, { shown }: ControlUse, level: GrantableLevel): AccessChange {
  if (!entry) {
    // What was to change is an entry with its own limit and end. A new one in its place would have neither.
    if (shown !== 'none') throw new Refusal('The entry is gone by now. Choose a level again to make a new one.');
    return { level };
  }
  const before = copyOf(requireAllowed(entry));
  const ofLevel = permissionsOf(level);
  return {
    ...before,
    level,
    granted: before.granted.filter((permission: Permission): boolean => !ofLevel.has(permission)),
    withheld: before.withheld.filter((permission: Permission): boolean => ofLevel.has(permission)),
  };
}

@Middlewares(['ownerOnly'])
/** The menu of an access panel for the level. For whoever has no entry yet, choosing one makes it. */
export default class AccessLevel extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menus come here. */
  override customId = /^access:level:/;

  /**
   * @param ctx What was chosen.
   * @returns Once it counts and the panel shows it, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    await useControl(ctx, (entry: AccessEntry | undefined, use: ControlUse): AccessChange =>
      withLevel(entry, use, chosenIn(ctx, grantableLevelSchema)),
    );
  }
}
