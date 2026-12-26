/**
 * The commands of `mlc`, taken from the `--help` of each, and what the bot may do with them. A command that is here
 * without `reads` or `refused` changes something: the model needs the owner's confirmation for it. So does any command
 * that is not here at all.
 */

import { z } from 'zod';

/** Why a command is not run from Discord. */
export const refusalReasonSchema = z.enum(['credentials', 'interactive', 'long-running']);

/** Why a command is not run from Discord. */
export type RefusalReason = z.infer<typeof refusalReasonSchema>;

/** What a command may carry and still only read. The global flags of {@link READING_GLOBALS} come on top. */
export interface ReadForm {
  /** The most arguments that are not flags; none when absent. */
  positionals?: number;
  /** Flags without a value. */
  flags?: readonly string[];
  /** Flags that take a value. */
  values?: readonly string[];
}

/** What the bot knows about one command. */
export interface CommandRule {
  /** Set when the command only reads, in this form. */
  reads?: ReadForm;
  /** Set when it is never run from Discord. */
  refused?: RefusalReason;
  /** Flags that make it a command that is never run from Discord. */
  refusedFlags?: Readonly<Record<string, RefusalReason>>;
  /** A first argument that matches makes the command one that takes or prints a credential. */
  secretArgument?: RegExp;
}

/** Flags every command takes that change neither what it does nor where it goes. `--socket` is not one of them. */
export const READING_GLOBALS: ReadonlySet<string> = new Set([
  '--json',
  '--no-color',
  '--no-autostart',
  '-v',
  '--verbose',
  '--for',
]);

/** The global flags that take a value. */
export const GLOBAL_VALUE_FLAGS: ReadonlySet<string> = new Set(['--for', '--socket']);

/** Other names `mlc` takes for a command, by the words that lead to it. */
export const COMMAND_ALIASES: Readonly<Record<string, string>> = {
  caps: 'capabilities',
  wf: 'workflow',
  project: 'cat',
  channel: 'ch',
  post: 'thread',
  skill: 'skills',
  'policy approvals list': 'ls',
  'policy approvals rm': 'revoke',
};

/** Settings that hold a credential: `auth.api_key.<provider>` and anything named like one. */
const SECRET_SETTING = /^auth\.|api[_-]?key\b|token|secret|password|credential/i;

const LIMIT = ['-n', '--limit'];
const CARDS: ReadForm = { positionals: 1, flags: ['--all'], values: ['--agent'] };

/** Every command, by the words that name it. */
export const COMMANDS: Readonly<Record<string, CommandRule>> = {
  daemon: { refused: 'long-running' },
  'subzero install': { refused: 'interactive' },
  'subzero uninstall': { refused: 'interactive' },
  'subzero status': { reads: {} },
  'sz status': { reads: {} },
  'sz ps': { reads: { flags: ['-a', '--attention'], values: ['--owner'] } },
  'sz budget': { reads: {} },
  'sz kill': {},
  'sz extend': {},
  'sz ack': {},
  'sz daemons': { reads: {} },
  'sz enable': {},
  'sz disable': {},
  'sz restart': {},
  'sz promote': {},
  'sz ui builds': { reads: {} },
  'sz ui apply': {},
  'sz ui rollback': {},
  status: { reads: {} },
  version: { reads: {} },
  'update status': { reads: {} },
  'update check': {},
  'update download': {},
  'update apply': {},
  'update rollback': {},
  'update install-local': {},
  'update verify': {},
  'update keys': { reads: {} },
  'adk install': { refused: 'long-running' },
  'adk status': { reads: {} },
  login: { refused: 'credentials' },
  logout: {},
  auth: { reads: {} },
  setting: { reads: { positionals: 1 }, secretArgument: SECRET_SETTING },
  models: { reads: { positionals: 1, flags: ['--detail'], values: ['--search'] } },
  capabilities: { reads: { positionals: 1, values: ['--agent'] } },
  helpers: { reads: {} },
  'helpers vision': {},
  'helpers audio': {},
  'helpers pdf-text': {},
  usage: { reads: {} },
  'usage resume': {},
  'usage cancel': {},
  'usage cap': { reads: {} },
  'usage cap set': {},
  'usage refresh': {},
  'usage pause': { reads: {} },
  'usage pause on': {},
  'usage pause off': {},
  'keys ls': { refused: 'credentials' },
  'keys set': { refused: 'credentials' },
  'keys rm': {},
  'keys use': {},
  'keys test': {},
  'keys import': { refused: 'credentials' },
  'providers ls': { reads: { positionals: 1, flags: ['--all'] } },
  'providers show': { reads: { positionals: 1 } },
  'providers refresh': {},
  'providers set': {},
  'providers enable-api': {},
  'workflow start': {},
  'workflow ls': { reads: { positionals: 1 } },
  'workflow show': { reads: { positionals: 1, flags: ['--all'] } },
  'workflow pause': {},
  'workflow resume': {},
  'workflow limit': {},
  'workflow decide': {},
  'workflow cancel': {},
  ls: { reads: { positionals: 1 } },
  'cat ls': { reads: {} },
  'cat new': {},
  'cat rm': {},
  'cat rename': {},
  'ch ls': { reads: { positionals: 1 } },
  'ch new': {},
  'ch rm': {},
  'ch rename': {},
  'ch icon': {},
  'thread ls': { reads: { positionals: 1 } },
  'thread new': {},
  send: { refusedFlags: { '-w': 'long-running', '--wait': 'long-running' } },
  tail: {
    reads: { positionals: 1, values: LIMIT },
    refusedFlags: { '-f': 'long-running', '--follow': 'long-running' },
  },
  chat: { refused: 'interactive' },
  'agent spawn': { refusedFlags: { '--chat': 'interactive' } },
  'agent ls': { reads: { positionals: 1, flags: ['-a', '--all'] } },
  'agent stop': {},
  'agent on': {},
  'agent off': {},
  'agent status': { reads: { positionals: 1 } },
  'agent mode': {},
  'agent set': {},
  'agent fire': {},
  'agent rehire': {},
  'agent summarize': {},
  'perm ls': { reads: { positionals: 1, flags: ['-a', '--all'] } },
  'perm allow': {},
  'perm deny': {},
  'policy check': { reads: { positionals: Infinity } },
  'policy blocks': { reads: {} },
  'policy block': {},
  'policy unblock': {},
  'policy instead': {},
  'policy reset': {},
  'policy approvals ls': { reads: {} },
  'policy approvals add': {},
  'policy approvals revoke': {},
  'policy timeout': { reads: {} },
  'policy plans': { reads: { positionals: 1 } },
  'goal set': {},
  'goal show': { reads: { positionals: 1 } },
  'goal clear': {},
  'goal ls': { reads: { flags: ['--all'], values: ['--project'] } },
  'nudge set': {},
  'nudge off': {},
  'nudge ls': { reads: { values: ['--project'] } },
  'watch ls': { reads: { flags: ['--all'], values: ['--project', '--agent'] } },
  'watch add': {},
  'watch rm': {},
  'watch pause': {},
  'watch resume': {},
  storage: { reads: { flags: ['--refresh'] } },
  'storage of': { reads: { positionals: 1, values: ['--project'] } },
  'storage clean': {},
  'storage auto': { reads: {} },
  'storage builds': { reads: {} },
  'storage builds estimate': { reads: {} },
  'storage builds set': {},
  'storage builds compress': {},
  'storage builds restore': {},
  'storage builds delete': {},
  'storage languages': { reads: { flags: ['--caches'] } },
  'storage languages list': { reads: {} },
  'storage languages show': { reads: { positionals: 1 } },
  'storage languages check': {},
  'storage languages add': {},
  'storage languages remove': {},
  search: { reads: { positionals: Infinity, values: LIMIT } },
  grep: { reads: { positionals: 2, values: LIMIT } },
  map: { reads: { positionals: 1, values: ['-b', '--budget', '-f', '--focus'] } },
  'mcp-servers ls': { reads: {} },
  'mcp-servers add': { refusedFlags: { '--env': 'credentials', '--header': 'credentials', '--bearer-env': 'credentials' } },
  'mcp-servers rm': {},
  'mcp-servers enable': {},
  'mcp-servers disable': {},
  'mcp-servers trust': {},
  'mcp-servers untrust': {},
  'mcp-servers restart': {},
  'import t3': {},
  index: { reads: { positionals: 1 } },
  merge: { reads: { values: ['-p', '--project'] } },
  'vcs log': { reads: { positionals: 1, values: ['-b', '--branch', ...LIMIT] } },
  'vcs branches': { reads: { positionals: 1 } },
  'vcs diff': { reads: { positionals: 2, flags: ['--stat'] } },
  'vcs merge': {},
  'vcs export': {},
  'vcs undo': {},
  'vcs deleted': { reads: { positionals: 1 } },
  'vcs recover': {},
  'vcs status': { reads: { positionals: 1, values: ['-b', '--branch'] } },
  'vcs commit': {},
  'vcs conflicts': { reads: { positionals: 1, values: ['--merge'] } },
  'vcs pick': {},
  'vcs show': { reads: { positionals: 3, values: ['--merge'] } },
  'vcs finish': {},
  'vcs abort': {},
  'memory search': { reads: { positionals: Infinity, values: [...LIMIT, '--near'] } },
  'memory get': { reads: { positionals: 2 } },
  'memory add': {},
  'memory review': { reads: { positionals: 1 } },
  'memory seed-aliases': {},
  'skills ls': { reads: { positionals: 1 } },
  'skills add': {},
  'skills show': { reads: { positionals: 2, flags: ['--body'] } },
  'skills load': {},
  'skills override': {},
  'skills rm': {},
  'skills commands': { reads: { positionals: 1 } },
  'skills fresh': {},
  'skills plan': { reads: CARDS },
  'skills approve': {},
  'skills deny': {},
  'skills answer': {},
  'decision plan': { reads: CARDS },
  'decision approve': {},
  'decision deny': {},
  'decision answer': {},
  'media tools': { reads: {} },
  'schedule add': {},
  'schedule list': { reads: { flags: ['--cron'] } },
  'schedule remove': {},
  'schedule pause': {},
  'schedule resume': {},
  mcp: { refused: 'long-running' },
};
