import { randomUUID } from 'node:crypto';
import type { AccessList, Actor, AuditLog, Deed } from '../access';
import type { Answer, AnswerHooks } from '../answer';
import { Refusal } from '../refusal';
import type { SpawnLog } from '../storage/spawnLog';
import { adminMayUse, adminVerdict } from './adminPolicy';
import type { MlcCli } from './cli';
import type { DiscoveredTool, Malachite, ToolResult } from './client';
import { classifyCommand, commandNamed, unlistedCommand, type Verdict } from './cliPolicy';
import { CLI_TOOL, cliTool, readCliArguments } from './cliTool';
import { formatCommand, splitCommandLine } from './commandLine';
import { commandOf } from './commandOf';
import { type GitPush, type PreparedPush, PUSH_DEFINITION, PUSH_TOOL, pushCommand, readPushArguments } from './push';
import { type ChildAgent, parseSpawnedName, type RoomMessage } from './replies';
import { readShellArguments, type Shell, shellDefinition, SHELL_TOOL } from './shell';
import type { HeldCall, ProposedCall } from './toolLoop';
import { isReadOnly } from './toolPolicy';

/** What the gate to Malachite is made of. */
export interface MalachiteGateOptions {
  /** The MCP connection; absent when no agent id is set. */
  malachite?: Malachite;
  /** The command line; absent in a bot that is not given one. */
  cli?: MlcCli;
  /** What pushes a project to its remote; absent without a command line. */
  push?: GitPush;
  /** The bot's shell; absent in a bot that is not given one. */
  shell?: Shell;
  /** Where the names of started agents are kept. */
  log: SpawnLog;
  /** Who may use the gate, and for what. */
  access: AccessList;
  /** Where everything is recorded that somebody had done. */
  audit: Pick<AuditLog, 'record'>;
  /** How long a proposal waits for its confirmation. */
  confirmMs: number;
  /** The clock, in milliseconds; the system's when absent. */
  now?: () => number;
}

/** An agent the bot started, as `/agents` shows it. */
export interface AgentStatus extends ChildAgent {
  /** The whole finish summary, only when one agent is asked for. */
  report?: string;
}

/** The agents the bot started, sorted by whether Malachite still has them. */
export interface Team {
  /** Those it has, newest first. */
  agents: string[];
  /** Those that are fired or no longer listed. */
  gone: string[];
}

/**
 * Goes on with what the model was doing, once its held call has run, and gives what to post. It takes who confirmed, for
 * what they may read and use by then, and reports to the hooks given here, no longer to those of the question.
 */
export type Resume = (result: ToolResult, confirmer: Actor, hooks?: AnswerHooks) => Promise<Answer>;

/** What was confirmed: a task of `/spawn` that started an agent, or a call of the model that ran. */
export type Confirmed =
  | { kind: 'spawned'; name: string }
  | { kind: 'ran'; tool: string; command?: string; result: ToolResult; resume: Resume };

/** A command the owner typed, as it ran. */
export interface TypedCommand {
  /** The command line, with its arguments as `mlc` got them. */
  command: string;
  /** What it printed. */
  result: ToolResult;
}

type Proposal =
  | { kind: 'task'; task: string }
  | { kind: 'call'; call: ProposedCall; resume: Resume; push?: PreparedPush };
/** A proposal as it waits: whose it is, and until when. */
type Held = Proposal & { userId: string; expiresAt: number };

/** What Malachite calls starting an agent and writing to one. */
const SPAWN_TOOL = 'spawn_agent';
const ASK_TOOL = 'ask_child';
/** How many of the latest agents an overview lists. */
const LISTED = 10;
/** The most started agents `/spawned` looks at, far more than a server has room for. */
const MOST_AGENTS = 500;
const BAD_ARGUMENTS = `\`${CLI_TOOL}\` takes {"args": [...]}: the arguments as a list of texts.`;
const BAD_PUSH = `\`${PUSH_TOOL}\` takes {"project": "...", "branch": "..."}: a project name and, if wanted, a branch name.`;
const NO_CLI = 'This bot has no `mlc` command line. If its computer has Malachite, set MALACHITE_MLC_PATH and restart the bot.';
const NO_PUSH = 'This bot has no `mlc` command line, so it cannot push.';
const BAD_SHELL = `\`${SHELL_TOOL}\` takes {"command": "..."}: one command line.`;
const NO_SHELL = 'This bot has no shell.';

/**
 * The only way from Discord to Malachite. Every method that does something takes the Discord user id of whoever typed
 * or pressed, and checks what they may do at that moment: the owner everything, whoever may see the status what
 * {@link adminVerdict} allows, everyone else nothing. It takes no roles, because no role gives any of this. What the
 * model wants changed is first proposed, then run by a separate confirmation of exactly that, by the one who asked. What
 * the owner types runs as typed. Whatever is run, started or pushed is recorded.
 */
export class MalachiteGate {
  /** What waits for its confirmation, by the id on its buttons. */
  private readonly pending = new Map<string, Held>();
  /** The clock, in milliseconds. */
  private readonly now: () => number;

  /**
   * @param options The connections, the log, the access list, the record and the confirmation time.
   */
  constructor(
    /** The connections, the log, the access list, the record and the confirmation time. */
    private readonly options: MalachiteGateOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Says whether a Discord user is the owner.
   *
   * @param userId The user.
   * @returns Whether it is.
   */
  isOwner(userId: string): boolean {
    return this.options.access.isOwner(userId);
  }

  /**
   * Says whether a Discord user may start agents and send them messages.
   *
   * @param userId The user.
   * @returns Whether they may.
   */
  mayGiveWork(userId: string): boolean {
    return this.options.access.can(this.actor(userId), 'agents');
  }

  /**
   * Says whether there is a Malachite to reach, or whether the bot has one of the ways to its computer.
   *
   * @param way Which: `malachite`, the MCP connection, `cli`, the command line, or `shell`, which needs no Malachite.
   *   When absent, either of the first two will do.
   * @returns Whether it is set up.
   */
  isSetUp(way?: 'malachite' | 'cli' | 'shell'): boolean {
    const { malachite, cli } = this.options;
    return (way ? this.options[way] : (malachite ?? cli)) !== undefined;
  }

  /**
   * Lists what Malachite offers the bot's agent over MCP, as far as the user may use it.
   *
   * @param userId Who asks.
   * @returns The tools; none without an agent id.
   */
  async tools(userId: string): Promise<DiscoveredTool[]> {
    this.requireStatus(userId);
    const tools = (await this.options.malachite?.tools()) ?? [];
    if (this.isOwner(userId)) return tools;
    const givesWork = this.mayGiveWork(userId);
    return tools.filter((tool: DiscoveredTool): boolean => adminMayUse(tool.name, givesWork));
  }

  /**
   * Describes the command line as a tool for the model, with what `mlc --help` says.
   *
   * @param userId Who asks.
   * @returns The tool, or nothing when the bot has no command line.
   */
  async commandLineTool(userId: string): Promise<DiscoveredTool | undefined> {
    this.requireStatus(userId);
    if (!this.options.cli) return undefined;
    return cliTool(await this.options.cli.help(), this.isOwner(userId) ? 'owner' : 'admin');
  }

  /**
   * Describes the push as a tool for the model. Pushing is the owner's alone.
   *
   * @param userId Who asks.
   * @returns The tool, or nothing when the bot cannot push or the user may not.
   */
  pushTool(userId: string): DiscoveredTool | undefined {
    this.requireStatus(userId);
    return this.isOwner(userId) && this.options.push ? PUSH_DEFINITION : undefined;
  }

  /**
   * Describes the shell as a tool for the model. It is the owner's alone.
   *
   * @param userId Who asks.
   * @returns The tool, or nothing when the bot has no shell or the user may not use it.
   */
  shellTool(userId: string): DiscoveredTool | undefined {
    this.requireStatus(userId);
    if (!this.isOwner(userId) || !this.options.shell) return undefined;
    return shellDefinition({ cli: this.isSetUp('cli'), malachite: this.isSetUp('malachite') });
  }

  /**
   * Says what happens to a call the model asks for on behalf of a user.
   *
   * @param userId Whose question led to it.
   * @param call The tool and its arguments.
   * @returns Whether it runs, needs that user's confirmation or is refused.
   */
  judge(userId: string, call: ProposedCall): Verdict {
    if (!this.isOwner(userId)) {
      const reason = this.options.access.refusal(this.actor(userId), 'status');
      return reason === undefined ? adminVerdict(call, this.mayGiveWork(userId)) : { kind: 'refused', reason };
    }
    if (call.tool === PUSH_TOOL) {
      if (!this.options.push) return { kind: 'refused', reason: NO_PUSH };
      return readPushArguments(call.args) ? { kind: 'confirm' } : { kind: 'refused', reason: BAD_PUSH };
    }
    if (call.tool === SHELL_TOOL) {
      // No command line is judged harmless: a shell's line says too little about what it does.
      if (!this.options.shell) return { kind: 'refused', reason: NO_SHELL };
      return readShellArguments(call.args) === undefined ? { kind: 'refused', reason: BAD_SHELL } : { kind: 'confirm' };
    }
    if (call.tool !== CLI_TOOL) return isReadOnly(call.tool) ? { kind: 'read' } : { kind: 'confirm' };
    const args = readCliArguments(call.args);
    return args ? classifyCommand(args) : { kind: 'refused', reason: BAD_ARGUMENTS };
  }

  /**
   * Runs a call that only reads. Any other is refused: it has to be proposed and confirmed.
   *
   * @param userId Who asks.
   * @param call The tool and its arguments.
   * @returns What it gave back.
   */
  async read(userId: string, call: ProposedCall): Promise<ToolResult> {
    const verdict = this.judge(userId, call);
    if (verdict.kind === 'refused') throw new Refusal(verdict.reason);
    if (verdict.kind === 'confirm') throw new Refusal(`\`${call.tool}\` needs a confirmation.`);
    return this.run(call);
  }

  /**
   * Runs a command line the owner typed, as typed: what it changes needs no further confirmation. Commands that take
   * or print credentials, ask questions or keep running are refused.
   *
   * @param userId Who typed it.
   * @param line The command, with or without the leading `mlc`.
   * @returns What ran and what it printed.
   */
  async typed(userId: string, line: string): Promise<TypedCommand> {
    this.options.access.requireOwner(userId);
    const words = splitCommandLine(line);
    const args = words[0] === 'mlc' ? words.slice(1) : words;
    if (!args.length) throw new Refusal('There is no command. Try `status` or `--help`.');
    const verdict = classifyCommand(args);
    if (verdict.kind === 'refused') throw new Refusal(verdict.reason);
    const cli = this.cli();
    const command = formatCommand(args);
    await this.record(userId, { action: 'ran', subject: CLI_TOOL, detail: command });
    return { command, result: await cli.run(args) };
  }

  /**
   * Holds the task of a new agent for confirmation. Nothing is started.
   *
   * @param userId Who asks.
   * @param task The task.
   * @returns The id that confirms it, and the exact text that would be sent.
   */
  propose(userId: string, task: string): { id: string; task: string } {
    this.requireWork(userId);
    this.mcp();
    const trimmed = task.trim();
    if (!trimmed) throw new Refusal('The task is empty.');
    return { id: this.hold(userId, { kind: 'task', task: trimmed }), task: trimmed };
  }

  /**
   * Holds a tool call for confirmation. Nothing is run, except that a push is prepared: the project is exported and
   * its commit made, so that what would be deleted can be shown. Nothing is pushed. A command `mlc` does not have is
   * refused with what `mlc` says of it, so that nobody is asked to run a guess.
   *
   * @param userId Who asked for what led to it.
   * @param call The tool and its arguments.
   * @param resume What goes on once it has run.
   * @returns The id that confirms it, and the prepared push if it is one.
   */
  async proposeCall(userId: string, call: ProposedCall, resume: Resume): Promise<HeldCall> {
    const verdict = this.judge(userId, call);
    if (verdict.kind === 'refused') throw new Refusal(verdict.reason);
    // A copy, so that what runs is what was shown.
    const shown = structuredClone(call);
    if (shown.tool === CLI_TOOL) await this.requireCommand(shown.args);
    const push = shown.tool === PUSH_TOOL ? await this.preparePush(shown.args) : undefined;
    return { id: this.hold(userId, { kind: 'call', call: shown, resume, push }), push };
  }

  /**
   * Runs what was proposed, once, for the one who asked, if they still may, and records it.
   *
   * @param userId Who confirms.
   * @param id What {@link MalachiteGate.propose} or {@link MalachiteGate.proposeCall} gave.
   * @returns What came of it.
   */
  async confirm(userId: string, id: string): Promise<Confirmed> {
    const held = this.own(userId, id);
    // Removed before the first await: a second press finds nothing.
    this.pending.delete(id);
    if (!held || held.expiresAt <= this.now()) {
      throw new Refusal('This confirmation has expired or was already used. Ask again.');
    }
    if (held.kind === 'task') {
      this.requireWork(userId);
      const malachite = this.mcp();
      const start = (): Promise<string> => malachite.spawn(held.task);
      return { kind: 'spawned', name: await this.start(userId, held.task, start, (name: string): string => name) };
    }
    const verdict = this.judge(userId, held.call);
    if (verdict.kind === 'refused') throw new Refusal(verdict.reason);
    const { tool } = held.call;
    // The command is repeated on the card, above what it printed.
    return { kind: 'ran', tool, command: commandOf(held.call), result: await this.carryOut(userId, held), resume: held.resume };
  }

  /**
   * Drops a proposal.
   *
   * @param userId Who cancels.
   * @param id What proposing it gave.
   * @returns Nothing.
   */
  cancel(userId: string, id: string): void {
    this.own(userId, id);
    this.pending.delete(id);
  }

  /**
   * Says whether a proposal still waits.
   *
   * @param id What proposing it gave.
   * @returns Whether it does.
   */
  isPending(id: string): boolean {
    return this.pending.has(id);
  }

  /**
   * Drops everything a user has proposed, for when what they may do changes. It does not come back with that.
   *
   * @param userId The user.
   * @returns Nothing.
   */
  forget(userId: string): void {
    for (const [id, held] of this.pending) if (held.userId === userId) this.pending.delete(id);
  }

  /**
   * The agents the bot started: all the latest ones, or one with its whole result.
   *
   * @param userId Who asks.
   * @param only The name of the one agent asked for.
   * @returns The agents, newest first.
   */
  async agents(userId: string, only?: string): Promise<AgentStatus[]> {
    this.requireStatus(userId);
    const agents = await this.started(only);
    // Malachite takes its time, and they may have lost the permission meanwhile.
    this.requireStatus(userId);
    return agents;
  }

  /** Looks up the agents for {@link MalachiteGate.agents}. */
  private async started(only: string | undefined): Promise<AgentStatus[]> {
    const malachite = this.mcp();
    const wanted = only?.trim().replace(/^@/, '').toLowerCase();
    if (wanted && !(await this.options.log.has(wanted))) {
      throw new Refusal('The bot did not start an agent of that name.');
    }
    const names = wanted ? [wanted] : await this.options.log.latest(LISTED);
    if (!names.length) return [];
    const listed = await malachite.children();
    const children = new Map(listed.map((child: ChildAgent): [string, ChildAgent] => [child.name, child]));
    const agents = names.map((name: string): AgentStatus => children.get(name) ?? { name, status: 'not found' });
    if (!wanted) return agents;
    const report = await malachite.report(wanted);
    return agents.map((agent: AgentStatus): AgentStatus => ({ ...agent, report }));
  }

  /**
   * Says which of the agents the bot started Malachite still has. Agents the bot did not start are never among them.
   *
   * @param userId Who asks; the owner.
   * @returns The agents.
   */
  async team(userId: string): Promise<Team> {
    this.options.access.requireOwner(userId);
    const malachite = this.mcp();
    const started = await this.options.log.latest(MOST_AGENTS);
    if (!started.length) return { agents: [], gone: [] };
    const listed = await malachite.children();
    const there = new Set(
      listed.flatMap((child: ChildAgent): string[] => (child.status === 'fired' ? [] : [child.name])),
    );
    return {
      agents: started.filter((name: string): boolean => there.has(name)),
      gone: started.filter((name: string): boolean => !there.has(name)),
    };
  }

  /**
   * Sends an agent the bot started a message, as the user typed it. No confirmation: they typed it themselves.
   *
   * @param userId Who typed it; someone who may give agents work.
   * @param agent The agent's name.
   * @param text The message.
   * @returns Once Malachite has it.
   */
  async tell(userId: string, agent: string, text: string): Promise<void> {
    this.requireWork(userId);
    if (!(await this.options.log.has(agent))) throw new Refusal('The bot did not start an agent of that name.');
    const malachite = this.mcp();
    await this.record(userId, { action: 'ran', subject: ASK_TOOL, detail: `@${agent}: ${text}` });
    await malachite.ask(agent, text);
  }

  /**
   * Reads what is in the rooms of agents the bot started, for posting their replies to their channels. It only reads,
   * and what it gives goes where only those look who may see what agents do, so it takes no user.
   *
   * @param agents The agents' names; any the bot did not start is left out.
   * @returns The messages by agent name.
   */
  async conversations(agents: readonly string[]): Promise<Map<string, RoomMessage[]>> {
    const started: string[] = [];
    for (const agent of agents) if (await this.options.log.has(agent)) started.push(agent);
    if (!started.length) return new Map();
    return this.mcp().conversations(started, this.now());
  }

  /** The user as the access list knows them here: without roles, because none gives what is behind the gate. */
  private actor(userId: string): Actor {
    return { id: userId, roleIds: [] };
  }

  /** Refuses whoever may not look at Malachite. */
  private requireStatus(userId: string): void {
    this.options.access.require(this.actor(userId), 'status');
  }

  /** Refuses whoever may not start agents and send them messages. */
  private requireWork(userId: string): void {
    this.options.access.require(this.actor(userId), 'agents');
  }

  /** Runs what was confirmed and records it. */
  private async carryOut(userId: string, { call, push }: Extract<Proposal, { kind: 'call' }>): Promise<ToolResult> {
    const written = commandOf(call) ?? JSON.stringify(call.args);
    if (call.tool === SPAWN_TOOL) {
      const nameIn = ({ text, isError }: ToolResult): string | undefined =>
        isError ? undefined : parseSpawnedName(text);
      return this.start(userId, written, (): Promise<ToolResult> => this.run(call), nameIn);
    }
    if (push) {
      await this.record(userId, { action: 'pushed', subject: push.project, detail: pushCommand(push) });
      return this.publisher().push(push);
    }
    await this.record(userId, { action: 'ran', subject: call.tool, detail: written });
    return this.run(call);
  }

  /**
   * Starts an agent, which is among those of `/agents` from then on, and records it under its name. A start that failed
   * is recorded without one: it may have begun all the same.
   */
  private async start<T>(
    userId: string,
    detail: string,
    work: () => Promise<T>,
    nameIn: (outcome: T) => string | undefined,
  ): Promise<T> {
    let name: string | undefined;
    try {
      const outcome = await work();
      name = nameIn(outcome);
      if (name) await this.options.log.add(name, this.now());
      return outcome;
    } finally {
      await this.record(userId, { action: 'started', subject: name ?? SPAWN_TOOL, detail });
    }
  }

  /**
   * Records what a user does. It is waited for before the deed: a command can end the bot, and one that fails half-way
   * was begun all the same. It never fails.
   */
  private record(actorId: string, deed: Omit<Deed, 'actorId'>): Promise<void> {
    return this.options.audit.record({ actorId, ...deed });
  }

  /** Runs a call where it belongs. Whether it may is the caller's to check. */
  private async run({ tool, args }: ProposedCall): Promise<ToolResult> {
    if (tool === SHELL_TOOL) {
      const command = readShellArguments(args);
      if (command === undefined) throw new Refusal(BAD_SHELL);
      if (!this.options.shell) throw new Refusal(NO_SHELL);
      return this.options.shell.run(command);
    }
    if (tool !== CLI_TOOL) return this.mcp().run(tool, args);
    const words = readCliArguments(args);
    if (!words) throw new Refusal(BAD_ARGUMENTS);
    const result = await this.cli().run(words);
    return result.usageError ? { text: await this.withHelp(words, result), isError: true } : result;
  }

  /** Refuses a command of the model's that `mlc` does not have. */
  private async requireCommand(args: ProposedCall['args']): Promise<void> {
    const words = readCliArguments(args);
    const question = words && unlistedCommand(words);
    if (!words || !question) return;
    const answer = await this.cli().run(question);
    if (answer.usageError) throw new Refusal(await this.withHelp(words, answer));
  }

  /** What `mlc` said of a command line it did not take, with the help to take the right one from. */
  private async withHelp(words: readonly string[], { text }: ToolResult): Promise<string> {
    const path = commandNamed(words);
    // The help of `mlc` itself is already in the tool's description.
    if (!path.length) return text;
    const help = await this.cli().run([...path, '--help']);
    return `${text}\n\n\`mlc ${path.join(' ')} --help\` says:\n${help.text}`;
  }

  /** Prepares the push these arguments ask for. */
  private preparePush(args: ProposedCall['args']): Promise<PreparedPush> {
    const request = readPushArguments(args);
    if (!request) throw new Refusal(BAD_PUSH);
    return this.publisher().prepare(request);
  }

  /** What pushes. */
  private publisher(): GitPush {
    if (!this.options.push) throw new Refusal(NO_PUSH);
    return this.options.push;
  }

  /** Keeps a proposal until it is confirmed, cancelled or too old, and gives its id. */
  private hold(userId: string, proposal: Proposal): string {
    for (const [id, held] of this.pending) if (held.expiresAt <= this.now()) this.pending.delete(id);
    const id = randomUUID();
    this.pending.set(id, { ...proposal, userId, expiresAt: this.now() + this.options.confirmMs });
    return id;
  }

  /** The waiting proposal, refused to everyone but the one it is for and to whoever may no longer propose. */
  private own(userId: string, id: string): Held | undefined {
    this.requireStatus(userId);
    const held = this.pending.get(id);
    if (held && held.userId !== userId) throw new Refusal('Only the one who asked for this may press its buttons.');
    return held;
  }

  /** The MCP connection, for what only it does. */
  private mcp(): Malachite {
    if (!this.options.malachite) {
      throw new Refusal('Malachite is not set up. Set MALACHITE_AGENT_ID or MALACHITE_MCP_URL and restart the bot.');
    }
    return this.options.malachite;
  }

  /** The command line. */
  private cli(): MlcCli {
    if (!this.options.cli) throw new Refusal(NO_CLI);
    return this.options.cli;
  }
}
