import {
  COMMAND_ALIASES,
  type CommandRule,
  COMMANDS,
  GLOBAL_VALUE_FLAGS,
  READING_GLOBALS,
  type RefusalReason,
} from './cliCommands';

/** What happens to a command: it runs, it waits for the owner's confirmation, or it is never run from here. */
export type Verdict = { kind: 'read' } | { kind: 'confirm' } | { kind: 'refused'; reason: string };

const READ: Verdict = { kind: 'read' };
const CONFIRM: Verdict = { kind: 'confirm' };
const HELP_FLAGS: ReadonlySet<string> = new Set(['-h', '--help']);
const VERSION_FLAGS: ReadonlySet<string> = new Set(['-V', '--version']);

const WHY: Record<RefusalReason, string> = {
  credentials: 'takes or prints a credential',
  interactive: 'asks questions as it runs',
  'long-running': 'keeps running',
};

/** The words that lead to a group of commands. */
const GROUPS: ReadonlySet<string> = new Set(
  Object.keys(COMMANDS).flatMap((command: string): string[] => {
    const words = command.split(' ');
    return words.slice(1).map((_: string, i: number): string => words.slice(0, i + 1).join(' '));
  }),
);

/** The name of the command `word` after `path`, or nothing when there is no such command. */
function child(path: readonly string[], word: string): string | undefined {
  const name = COMMAND_ALIASES[[...path, word].join(' ')] ?? word;
  const command = [...path, name].join(' ');
  return Object.hasOwn(COMMANDS, command) || GROUPS.has(command) ? name : undefined;
}

/** The command these words name, or nothing when one of them does not belong. */
function commandPath(words: readonly string[]): string[] | undefined {
  const path: string[] = [];
  for (const word of words) {
    const name = child(path, word);
    if (name === undefined) return undefined;
    path.push(name);
  }
  return path;
}

/** Whether all this does is print a help text or the version. Anything else next to them is not taken on trust. */
function asksForHelp(args: readonly string[]): boolean {
  const [first = ''] = args;
  const last = args.at(-1) ?? '';
  if (args.length === 1 && VERSION_FLAGS.has(first)) return true;
  if (HELP_FLAGS.has(last) && commandPath(args.slice(0, -1))) return true;
  const help = args.indexOf('help');
  if (help < 0 || !commandPath(args.toSpliced(help, 1))) return false;
  return help === 0 || GROUPS.has(commandPath(args.slice(0, help))?.join(' ') ?? '');
}

/** The flags and the other arguments of what follows a command's name. */
function readArguments(rest: readonly string[], values: ReadonlySet<string>): { flags: string[]; positionals: string[] } {
  const flags: string[] = [];
  const positionals: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] ?? '';
    if (token === '--') {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const [name = token] = token.split('=', 1);
      flags.push(name);
      if (values.has(name) && !token.includes('=')) i++;
    } else if (token.startsWith('-') && token.length > 1) {
      // Short flags may be written together, the last with its value: `-vn5`.
      for (let letter = 1; letter < token.length; letter++) {
        const name = `-${token[letter]}`;
        flags.push(name);
        if (!values.has(name)) continue;
        if (letter === token.length - 1) i++;
        break;
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals };
}

/** Why the command is never run from here, if it is not. */
function refusalOf(
  rule: CommandRule,
  rest: readonly string[],
  flags: readonly string[],
  positionals: readonly string[],
): RefusalReason | undefined {
  if (rule.refused) return rule.refused;
  // Also a refused flag standing where a value would: better refused than run by mistake.
  const end = rest.indexOf('--');
  const given = [...flags, ...rest.slice(0, end < 0 ? rest.length : end).map((t: string): string => t.split('=', 1)[0] ?? t)];
  for (const flag of given) {
    const reason = rule.refusedFlags?.[flag];
    if (reason) return reason;
  }
  return rule.secretArgument?.test(positionals[0] ?? '') ? 'credentials' : undefined;
}

/** A refusal that sends the owner to their terminal. */
function refused(what: string): Verdict {
  return { kind: 'refused', reason: `${what}, so the bot does not run it. Use your terminal.` };
}

/**
 * Reads a command line as far as it names commands: their names, the global flags ahead of them, and where the first
 * word stands that is neither.
 */
function locate(args: readonly string[]): { path: string[]; before: string[]; next: number } {
  const path: string[] = [];
  const before: string[] = [];
  let next = 0;
  while (next < args.length) {
    const token = args[next] ?? '';
    if (token.startsWith('-')) {
      const [name = token] = token.split('=', 1);
      if (!READING_GLOBALS.has(name) && !GLOBAL_VALUE_FLAGS.has(name)) break;
      before.push(name);
      next += GLOBAL_VALUE_FLAGS.has(name) && !token.includes('=') ? 2 : 1;
      continue;
    }
    const name = child(path, token);
    if (name === undefined) break;
    path.push(name);
    next++;
  }
  return { path, before, next };
}

/**
 * The commands a command line names, up to the first word that is none.
 *
 * @param args The arguments after `mlc`, one per element.
 * @returns Their names, such as `workflow` and `show`; none when it does not start with a command.
 */
export function commandNamed(args: readonly string[]): string[] {
  return locate(args).path;
}

/**
 * The question to `mlc` about a command the bot does not know: it may be new to `mlc`, or guessed.
 *
 * @param args The arguments after `mlc`, one per element.
 * @returns The `help` command that succeeds only when there is such a command, or nothing when the bot knows it.
 */
export function unlistedCommand(args: readonly string[]): string[] | undefined {
  const { path, next } = locate(args);
  const command = path.join(' ');
  const word = args[next];
  // After a command that has none under it, a further word is its argument.
  if (word === undefined || word.startsWith('-') || (path.length > 0 && !GROUPS.has(command))) return undefined;
  const asked = word === 'help' ? args.slice(next + 1).filter((t: string): boolean => !t.startsWith('-')) : [word];
  return ['help', ...path, ...asked];
}

/**
 * Decides what happens to a command. It reads the arguments as `mlc` does, and whatever it cannot place is not taken
 * to be harmless.
 *
 * @param args The arguments after `mlc`, one per element.
 * @returns The verdict.
 */
export function classifyCommand(args: readonly string[]): Verdict {
  if (args[0] === 'mlc') return { kind: 'refused', reason: 'Leave out the leading `mlc`: give the arguments only.' };
  if (asksForHelp(args)) return READ;
  if (args.includes('-')) return refused('`-` makes `mlc` wait for what you type');

  const { path, before, next } = locate(args);
  const command = path.join(' ');
  const rule = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!rule) {
    // An option the bot does not know, ahead of the command, could hide which command this is.
    return args[next]?.startsWith('-') ? refused('The bot cannot tell which command these options belong to') : CONFIRM;
  }

  const rest = args.slice(next);
  const values = new Set([...GLOBAL_VALUE_FLAGS, ...(rule.reads?.values ?? [])]);
  const { flags, positionals } = readArguments(rest, values);
  const reason = refusalOf(rule, rest, flags, positionals);
  if (reason) return refused(`\`mlc ${command}\` ${WHY[reason]}`);

  const form = rule.reads;
  if (!form) return CONFIRM;
  const known = new Set([...READING_GLOBALS, ...(form.flags ?? []), ...(form.values ?? [])]);
  const reads = [...before, ...flags].every((flag: string): boolean => known.has(flag));
  return reads && positionals.length <= (form.positionals ?? 0) ? READ : CONFIRM;
}
