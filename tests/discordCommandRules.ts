import { z } from 'zod';

// The rules Discord publishes for a server's slash commands. The fake Discord accepts anything, so without these a
// command Discord refuses would only show against the real one, and one refused command loses the whole upload.
// https://docs.discord.com/developers/interactions/application-commands

const NAME = /^[-_\u02BC\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;

/** The option types: the two that make a command a set of commands, and the ones that take text or numbers. */
const SUB_COMMAND = 1;
const SUB_COMMAND_GROUP = 2;
const STRING = 3;
const INTEGER = 4;
const NUMBER = 10;

const name = z
  .string()
  .regex(NAME, 'name: 1-32 letters, digits, - or _')
  .refine((value: string): boolean => value === value.toLowerCase(), 'name: lower case');
const description = z.string().min(1, 'description: empty').max(100, 'description: over 100 characters');

const choice = z.object({
  name: z.string().min(1).max(100),
  value: z.union([z.string().max(100), z.number()]),
});

const option = z.object({
  type: z.int().min(1).max(11),
  name,
  description,
  required: z.boolean().optional(),
  choices: z.array(choice).max(25, 'choices: over 25').optional(),
  autocomplete: z.boolean().optional(),
  min_length: z.int().min(0).max(6000).optional(),
  max_length: z.int().min(1).max(6000).optional(),
  get options() {
    return z.array(option).optional();
  },
});

/** One option as Discord takes it. */
type Option = z.infer<typeof option>;

const permissions = z.string().regex(/^\d+$/, 'permissions: a bit set as text').nullish();

/** What people type: `/` and a name. */
const slashCommand = z.object({
  type: z.literal(1),
  name,
  description,
  options: z.array(option).optional(),
  default_member_permissions: permissions,
});

/** An entry of the menu of a person (2) or of a message (3). */
const menu = z.object({
  type: z.literal([2, 3]),
  name: z.string().trim().min(1, 'name: empty').max(32, 'name: over 32 characters'),
  description: z.literal('', 'description: a menu has none').optional(),
  options: z.array(z.never('options: a menu has none')).optional(),
  default_member_permissions: permissions,
});

const command = z.discriminatedUnion('type', [slashCommand, menu]);

/** The most of each kind a server can have, and what to call them. */
const MOST: ReadonlyMap<number, { most: number; kind: string }> = new Map([
  [1, { most: 100, kind: 'commands' }],
  [2, { most: 15, kind: 'menus of people' }],
  [3, { most: 15, kind: 'menus of messages' }],
]);

/** Whether no two have the same name. */
function distinct(entries: readonly { name: string }[]): boolean {
  return new Set(entries.map((entry): string => entry.name)).size === entries.length;
}

/** The characters Discord counts against a command's limit: names, descriptions and choice values. */
function length(node: { name: string; description: string; options?: Option[] | undefined }): number {
  const nested = (node.options ?? []).map(
    (child: Option): number =>
      length(child) +
      (child.choices ?? []).reduce((sum, entry): number => sum + entry.name.length + String(entry.value).length, 0),
  );
  return node.name.length + node.description.length + nested.reduce((sum, part): number => sum + part, 0);
}

/** What is wrong with the options of a command, a group (`depth` 1) or a subcommand, and with theirs. */
function problems(options: readonly Option[], path: string, inside: 'command' | 'group' | 'subcommand'): string[] {
  const found: string[] = [];
  if (options.length > 25) found.push(`${path}: over 25 options`);
  if (!distinct(options)) found.push(`${path}: two options of one name`);
  const nesting = options.filter((entry): boolean => entry.type <= SUB_COMMAND_GROUP);
  if (nesting.length && nesting.length !== options.length) found.push(`${path}: subcommands next to options`);
  if (inside === 'group' && options.some((entry): boolean => entry.type !== SUB_COMMAND)) {
    found.push(`${path}: a group holds only subcommands`);
  }
  if (inside === 'subcommand' && nesting.length) found.push(`${path}: nothing nests in a subcommand`);
  const firstOptional = options.findIndex((entry): boolean => !entry.required);
  if (!nesting.length && firstOptional >= 0 && options.slice(firstOptional).some((entry): boolean => !!entry.required)) {
    found.push(`${path}: a required option after an optional one`);
  }
  for (const entry of options) {
    const at = `${path} ${entry.name}`;
    if (entry.choices && entry.autocomplete) found.push(`${at}: choices and autocomplete`);
    if (entry.choices && ![STRING, INTEGER, NUMBER].includes(entry.type)) found.push(`${at}: choices on this type`);
    if (entry.choices && !distinct(entry.choices)) found.push(`${at}: two choices of one name`);
    if ((entry.min_length ?? entry.max_length) !== undefined && entry.type !== STRING) {
      found.push(`${at}: a length on something that is not text`);
    }
    if (entry.type === SUB_COMMAND_GROUP) found.push(...problems(entry.options ?? [], at, 'group'));
    else if (entry.type === SUB_COMMAND) found.push(...problems(entry.options ?? [], at, 'subcommand'));
    else if (entry.options?.length) found.push(`${at}: options on a value`);
  }
  return found;
}

/**
 * Checks what is sent to register a server's commands.
 *
 * @param body The request body.
 * @returns What Discord would refuse; empty when nothing.
 */
export function refusedByDiscord(body: unknown): string[] {
  const parsed = z.array(command).safeParse(body);
  if (!parsed.success) {
    return parsed.error.issues.map((issue): string => `${issue.path.join('.')}: ${issue.message}`);
  }
  const found: string[] = [];
  for (const [type, { most, kind }] of MOST) {
    const entries = parsed.data.filter((entry): boolean => entry.type === type);
    if (entries.length > most) found.push(`over ${most} ${kind}`);
    if (!distinct(entries)) found.push(`two ${kind} of one name`);
  }
  for (const entry of parsed.data) {
    if (entry.type !== 1) continue;
    found.push(...problems(entry.options ?? [], `/${entry.name}`, 'command'));
    if (length(entry) > 8000) found.push(`/${entry.name}: over 8000 characters`);
  }
  return found;
}
