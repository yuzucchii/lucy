import { ComponentCommand, type ComponentContext, Middlewares } from 'seyfert';
import { z } from 'zod';
import { type AccessChange, permissionsGivenBy, permissionsOf } from '../access';
import { OUT_OF_DATE } from '../discord/accessControls';
import { type AllowingEntry, copyOf, requireAllowed, useControl } from '../discord/accessPanel';
import { type AccessEntry, type Permission, PERMISSIONS, permissionSchema } from '../models/accessEntry';
import { Refusal } from '../refusal';

/** What was chosen: any of the permissions, or none. */
const chosenSchema = z.array(permissionSchema);

/** A row of a message, as Discord gives it, with what its menu offers and showed as chosen. */
const rowSchema = z.object({
  components: z.array(
    z.object({
      custom_id: z.string().optional(),
      options: z.array(z.object({ value: z.string(), default: z.boolean().optional() })).optional(),
    }),
  ),
});

/** A permission as the used menu showed it, and whether it is chosen in it now. */
interface Ticked {
  readonly permission: Permission;
  readonly before: boolean;
  readonly now: boolean;
}

/**
 * What the menu showed and what is chosen in it now. Refuses what it does not offer.
 *
 * @param last What was chosen in it before that, when its panel has not been shown anew since: Discord sends along what
 *   the panel showed, and not what was chosen on it.
 */
function tickedIn(ctx: ComponentContext<'StringSelect'>, last: readonly Ticked[] | undefined): Ticked[] {
  const chosen = chosenSchema.safeParse(ctx.interaction.values);
  const options = ctx.message.components
    .flatMap((row) => rowSchema.safeParse(row.toJSON()).data?.components ?? [])
    .find(({ custom_id: id }: { custom_id?: string }): boolean => id === ctx.customId)?.options;
  if (!chosen.success || !options) throw new Refusal(OUT_OF_DATE);
  const offered = options.map(({ value }: { value: string }): string => value);
  if (!chosen.data.every((permission: Permission): boolean => offered.includes(permission))) throw new Refusal(OUT_OF_DATE);
  return options.flatMap(({ value, default: wasShown = false }: { value: string; default?: boolean }): Ticked[] => {
    const { data: permission } = permissionSchema.safeParse(value);
    if (!permission) return [];
    const before = last?.find((one: Ticked): boolean => one.permission === permission)?.now ?? wasShown;
    return [{ permission, before, now: chosen.data.includes(permission) }];
  });
}

/**
 * Changes single permissions of an entry. Only what was changed in the menu is changed: the menu sends everything that
 * is chosen in it, and what of that has changed since it was shown is not to be undone.
 */
function withTicked(entry: AllowingEntry, ticked: readonly Ticked[]): AccessChange {
  const differing = (now: boolean): Permission[] =>
    ticked.filter((one: Ticked): boolean => one.before !== now && one.now === now).map((one: Ticked) => one.permission);
  const added = new Set(differing(true));
  const taken = new Set(differing(false));
  // Agents without Status is of little use: the button that starts one takes both.
  if (added.has('agents')) added.add('status');
  else if (taken.has('status')) taken.add('agents');
  const given = permissionsGivenBy(entry);
  const has = (permission: Permission): boolean =>
    added.has(permission) || (given.has(permission) && !taken.has(permission));
  const ofLevel = permissionsOf(entry.level);
  const single = PERMISSIONS.filter((permission: Permission): boolean => permission !== 'chat');
  return {
    ...copyOf(entry),
    granted: single.filter((permission: Permission): boolean => has(permission) && !ofLevel.has(permission)),
    withheld: single.filter((permission: Permission): boolean => !has(permission) && ofLevel.has(permission)),
  };
}

@Middlewares(['ownerOnly'])
/** The menu of an access panel for the single permissions. */
export default class AccessPermissions extends ComponentCommand {
  /** Only what is chosen in a menu of texts comes here. */
  componentType = 'StringSelect' as const;
  /** Which menus come here. */
  override customId = /^access:permissions:/;
  /** What was last chosen on panels that have not been shown anew since, by their message. */
  private readonly unshown = new Map<string, readonly Ticked[]>();

  /**
   * @param ctx What was chosen.
   * @returns Once it counts and the panel shows it, or the owner was told why it does not.
   */
  async run(ctx: ComponentContext<'StringSelect'>): Promise<void> {
    const { id } = ctx.message;
    let ticked: readonly Ticked[] | undefined;
    try {
      await useControl(ctx, (entry: AccessEntry | undefined): AccessChange => {
        const allowed = requireAllowed(entry);
        ticked = tickedIn(ctx, this.unshown.get(id));
        this.unshown.set(id, ticked);
        return withTicked(allowed, ticked);
      });
    } finally {
      // The panel shows it by now, unless something else was chosen on it meanwhile.
      if (this.unshown.get(id) === ticked) this.unshown.delete(id);
    }
  }
}
