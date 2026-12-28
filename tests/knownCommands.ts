import { ApplicationCommandOptionType, ApplicationCommandType, Command, ContextMenuCommand } from 'seyfert';
import { z } from 'zod';
import { type Handler, handlersIn } from './botHandlers';

const optionSchema = z.object({
  type: z.enum(ApplicationCommandOptionType),
  name: z.string(),
  required: z.boolean().optional(),
  choices: z.array(z.object({ name: z.string(), value: z.union([z.string(), z.number()]) })).optional(),
  min_value: z.number().optional(),
  max_value: z.number().optional(),
  get options() {
    return z.array(optionSchema).optional();
  },
});

/** Something a command can be given, or a command that is part of another. */
type Option = z.infer<typeof optionSchema>;

const commandSchema = z.object({
  type: z.enum(ApplicationCommandType),
  name: z.string(),
  options: z.array(optionSchema).optional(),
});

/** A command or an entry of a menu, as Discord is told of it. */
type Registered = z.infer<typeof commandSchema>;

/** What the bot tells Discord of its commands. The files that hold only a part of one are left out. */
async function registered(): Promise<Registered[]> {
  return (await handlersIn('commands')).flatMap(({ handler }: Handler): Registered[] => {
    const command: unknown = typeof handler === 'function' ? Reflect.construct(handler, []) : undefined;
    const isWhole = command instanceof Command || command instanceof ContextMenuCommand;
    return isWhole ? [commandSchema.parse(command.toJSON())] : [];
  });
}

/** What can be typed after a slash, each with the options it takes. */
function typable({ name, options = [] }: Pick<Option, 'name' | 'options'>): [string, readonly Option[]][] {
  const { Subcommand, SubcommandGroup } = ApplicationCommandOptionType;
  const parts = options.filter(({ type }: Option): boolean => type === Subcommand || type === SubcommandGroup);
  return parts.length
    ? parts.flatMap((part: Option) => typable({ ...part, name: `${name} ${part.name}` }))
    : [[name, options]];
}

/** Whether an option can be given a value, as somebody sees it in Discord. */
function takes({ type, choices, min_value: least = -Infinity, max_value: most = Infinity }: Option, value: string): boolean {
  if (choices) return choices.some((choice): boolean => value === choice.name || value === choice.value);
  switch (type) {
    case ApplicationCommandOptionType.Integer:
      return /^\d+$/.test(value) && Number(value) >= least && Number(value) <= most;
    case ApplicationCommandOptionType.Boolean:
      return value === 'True' || value === 'False';
    case ApplicationCommandOptionType.User:
    case ApplicationCommandOptionType.Mentionable:
      return value.startsWith('@');
    default:
      return value !== '';
  }
}

/** The commands and menus of the bot, for tests that look at what a text says of them. */
export interface KnownCommands {
  /** The entries that the menu of a message has. */
  menus: readonly string[];
  /** The commands that only hold others, such as `access`. */
  groups: ReadonlySet<string>;
  /**
   * What is wrong with a command as a text has it, such as `/remind me` or `/ask question:why?`; nothing when Discord
   * would take it like that.
   */
  mistakesIn: (written: string) => string[];
}

/**
 * Reads the commands and menus of the bot.
 *
 * @returns They.
 */
export async function knownCommands(): Promise<KnownCommands> {
  const known = await registered();
  const ofType = (wanted: ApplicationCommandType): Registered[] =>
    known.filter(({ type }: Registered): boolean => type === wanted);
  const commands = new Map(ofType(ApplicationCommandType.ChatInput).flatMap(typable));
  return {
    menus: ofType(ApplicationCommandType.Message).map(({ name }: Registered): string => name),
    groups: new Set([...commands.keys()].filter((name: string): boolean => name.includes(' ')).map((name) => name.split(' ')[0] ?? '')),
    mistakesIn: (written: string): string[] => {
      const [command = '', ...rest] = written.split(/\s+(?=[a-z_]+:)/);
      const options = commands.get(command.slice(1));
      if (!options) return [`there is no ${command}`];
      const given = new Map(
        rest.map((text: string): [string, string] => [text.slice(0, text.indexOf(':')), text.slice(text.indexOf(':') + 1)]),
      );
      const wrong = [...given].filter(([name, value]: [string, string]): boolean => {
        const option = options.find((candidate: Option): boolean => candidate.name === name);
        return !option || !takes(option, value);
      });
      // One that stands there without any options is only named. The others are there to be typed like that.
      const missing = given.size
        ? options.filter(({ name, required }: Option): boolean => required === true && !given.has(name))
        : [];
      return [
        ...wrong.map(([name, value]: [string, string]): string => `${command} does not take ${name}:${value}`),
        ...missing.map(({ name }: Option): string => `${command} needs ${name}`),
      ];
    },
  };
}
