import { ActionRow, Button, ButtonStyle, type ComponentContext, StringSelectMenu, StringSelectOption } from 'seyfert';
import { z } from 'zod';
import { PERMISSION_TEXTS, permissionsGivenBy, ROLE_PERMISSIONS } from '../access';
import {
  type AccessEntry,
  GRANTABLE_LEVELS,
  type GrantableLevel,
  type Permission,
  PERMISSIONS,
  type SubjectKind,
  subjectKindSchema,
} from '../models/accessEntry';
import { Refusal } from '../refusal';
import { type AccessView, DURATION_TEXTS, type Duration, DURATIONS } from './accessTexts';

/** What there is to use on a panel. */
export const PANEL_CONTROLS = ['level', 'permissions', 'limit', 'time', 'block', 'unblock', 'remove'] as const;

/** One of {@link PANEL_CONTROLS}. */
export type PanelControl = (typeof PANEL_CONTROLS)[number];

/** Validates {@link PanelControl}. */
export const panelControlSchema = z.enum(PANEL_CONTROLS);

/** What a panel can show of an entry: that there is none, one that lets in, or a block. */
export const SHOWN_ENTRIES = ['none', 'allowed', 'blocked'] as const;

/** One of {@link SHOWN_ENTRIES}. */
export type ShownEntry = (typeof SHOWN_ENTRIES)[number];

/** Validates {@link ShownEntry}. */
export const shownEntrySchema = z.enum(SHOWN_ENTRIES);

/** The daily limits a panel offers. */
export const DAILY_LIMITS = ['none', '5', '10', '25', '50', '100'] as const;

/** One of {@link DAILY_LIMITS}. */
export type DailyLimit = (typeof DAILY_LIMITS)[number];

/** Validates {@link DailyLimit}. */
export const dailyLimitSchema = z.enum(DAILY_LIMITS);

/** The use of a control of a panel. */
export interface ControlUse {
  /** The control. */
  readonly control: PanelControl;
  /** Whether the panel is for a person or for a role. */
  readonly kind: SubjectKind;
  /** The Discord snowflake of the person or the role. */
  readonly id: string;
  /** What the panel showed when it was used. By then something else can count. */
  readonly shown: ShownEntry;
}

/** What is said of a control that is on no panel, or on one of an earlier version. */
export const OUT_OF_DATE = 'This panel is out of date. Open it again with /access edit.';

const snowflakeSchema = z.string().regex(/^\d{17,20}$/);
/** The parts of a control's custom id: what it belongs to, what it is, whom the panel is for, and what it shows. */
const customIdSchema = z.tuple([
  z.literal('access'),
  panelControlSchema,
  subjectKindSchema,
  snowflakeSchema,
  shownEntrySchema,
]);

function shownAs(entry: AccessEntry | undefined): ShownEntry {
  if (!entry) return 'none';
  return entry.level === 'blocked' ? 'blocked' : 'allowed';
}

/**
 * A control's custom id. It says whom the panel is for and what it shows. That is all a control has to know, so it works
 * after a restart, and what was meant for something else than what counts by now can be told apart.
 */
function customIdOf(control: PanelControl, { subject: { kind, id }, entry }: AccessView): string {
  return ['access', control, kind, id, shownAs(entry)].join(':');
}

/**
 * Reads what was used on a panel.
 *
 * @param customId The custom id of the control.
 * @returns It. Throws a {@link Refusal} when no panel has such a control.
 */
export function readControl(customId: string): ControlUse {
  const { data } = customIdSchema.safeParse(customId.split(':'));
  if (!data) throw new Refusal(OUT_OF_DATE);
  const [, control, kind, id, shown] = data;
  return { control, kind, id, shown };
}

/**
 * Reads the one thing that was chosen in a menu of a panel.
 *
 * @param ctx The used menu.
 * @param schema The things there are.
 * @returns It. Throws a {@link Refusal} for anything else.
 */
export function chosenIn<T>({ interaction }: ComponentContext<'StringSelect'>, schema: z.ZodType<T>): T {
  const { data } = z.tuple([schema]).safeParse(interaction.values);
  if (!data) throw new Refusal(OUT_OF_DATE);
  return data[0];
}

function menu(
  control: PanelControl,
  view: AccessView,
  placeholder: string,
  options: StringSelectOption[],
): StringSelectMenu {
  return new StringSelectMenu().setCustomId(customIdOf(control, view)).setPlaceholder(placeholder).setOptions(options);
}

function option(value: string, label: string, isChosen: boolean): StringSelectOption {
  return new StringSelectOption().setValue(value).setLabel(label).setDefault(isChosen);
}

function levelMenu(view: AccessView): StringSelectMenu {
  const { subject, entry } = view;
  // With a role, whoever hands out roles in Discord would make admins.
  const levels = GRANTABLE_LEVELS.filter((level: GrantableLevel): boolean => subject.kind === 'user' || level === 'member');
  const options = levels.map((level: GrantableLevel): StringSelectOption =>
    option(level, `Level: ${level}`, entry?.level === level),
  );
  return menu('level', view, entry?.level === 'blocked' ? 'Level: blocked' : 'Choose a level', options);
}

function permissionsMenu(view: AccessView): StringSelectMenu {
  const { subject, entry, agentsForOwnerAlone } = view;
  const given = entry ? permissionsGivenBy(entry) : new Set<Permission>();
  const offered = PERMISSIONS.filter((permission: Permission): boolean => {
    if (permission === 'chat') return false;
    if (subject.kind === 'role') return ROLE_PERMISSIONS.has(permission);
    return permission !== 'agents' || !agentsForOwnerAlone;
  });
  const options = offered.map((permission: Permission): StringSelectOption => {
    const { name, sentence } = PERMISSION_TEXTS[permission];
    const label = permission === 'agents' ? `${name}, together with ${PERMISSION_TEXTS.status.name}` : name;
    return option(permission, label, given.has(permission)).setDescription(sentence);
  });
  const placeholder = given.size ? 'Nothing but Chat' : 'Permissions';
  return menu('permissions', view, placeholder, options).setValuesLength({ min: 0, max: options.length });
}

function limitMenu(view: AccessView): StringSelectMenu {
  const current = view.entry?.dailyQuestions ?? null;
  const options = DAILY_LIMITS.map((limit: DailyLimit): StringSelectOption =>
    option(limit, limit === 'none' ? 'No daily limit' : `${limit} questions a day`, limit === String(current ?? 'none')),
  );
  // The number is seen when it is none of these, as after `/access add` with one of its own.
  return menu('limit', view, `${current ?? 'No'} questions a day`, options);
}

function timeMenu(view: AccessView): StringSelectMenu {
  const holdsAlways = view.entry?.expiresAt === null;
  const options = DURATIONS.map((duration: Duration): StringSelectOption => {
    const { name, ms } = DURATION_TEXTS[duration];
    return option(duration, ms === null ? 'Holds always' : `Ends ${name} from now`, ms === null && holdsAlways);
  });
  return menu('time', view, view.entry ? 'Holds until the time above' : 'How long', options);
}

/**
 * Makes what there is to use on a panel. What takes an entry is switched off without one, and most of it for a block.
 *
 * @param view How the person or the role stands.
 * @returns The rows of menus and buttons; none for the owner.
 */
export function controlsFor(view: AccessView): ActionRow<Button | StringSelectMenu>[] {
  const { subject, isHere, entry, standing } = view;
  if (standing?.source.kind === 'owner') return [];
  const button = (control: PanelControl, label: string, style: ButtonStyle): Button =>
    new Button().setCustomId(customIdOf(control, view)).setLabel(label).setStyle(style);
  const isBlocked = entry?.level === 'blocked';
  const isGone = subject.kind === 'role' && !isHere;
  const isFixed = !entry || isBlocked || isGone;
  const menus = [
    levelMenu(view).setDisabled(isBlocked || isGone),
    permissionsMenu(view).setDisabled(isFixed),
    limitMenu(view).setDisabled(isFixed),
    timeMenu(view).setDisabled(!entry || isGone),
  ];
  const block = isBlocked
    ? button('unblock', 'Unblock', ButtonStyle.Success)
    : button('block', 'Block', ButtonStyle.Danger);
  // A block is lifted with its own button alone, so that a panel from before it does not do that by mistake.
  const remove = button('remove', 'Remove', ButtonStyle.Secondary).setDisabled(!entry || isBlocked);
  return [
    ...menus.map((one: StringSelectMenu) => new ActionRow<StringSelectMenu>().setComponents([one])),
    new ActionRow<Button>().setComponents(subject.kind === 'user' ? [block, remove] : [remove]),
  ];
}
