import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AccessList, AuditLog } from '../access';
import { StoppedError } from '../llm/errors';
import { Refusal } from '../refusal';
import { type SerialQueue, serialQueue } from '../serialQueue';
import { repliesIn } from './agentRoom';
import { MalachiteError } from './client';
import { Program, type ProgramOutput } from './program';
import { type Approval, bareId, progressReader, type ReplyProgress } from './replyProgress';

/** How to reach the Malachite agent that writes the replies. */
export interface ReplyAgentOptions {
  /** The `mlc` program. */
  command: string;
  /** Arguments before the command's own, for running a stand-in. */
  commandArgs?: string[];
  /** The bot's environment. `mlc` gets it without the variables that hold secrets. */
  env: NodeJS.ProcessEnv;
  /** The agent. */
  agentId: string;
  /** Says who the owner is: only what they write reaches the agent. */
  access: Pick<AccessList, 'requireOwner'>;
  /** Where the requests are recorded that were allowed or denied from here. */
  audit: Pick<AuditLog, 'record'>;
  /** The bot's own keys. They are blanked out of what the agent says. */
  secrets?: readonly string[];
  /** How long it has for one reply. */
  replyMinutes: number;
  /** How long it works without a step before Discord shows that it does; three seconds when absent. */
  firstStatusMs?: number;
}

/** What one message asks of the wait for its reply. */
export interface AskOptions {
  /** Told what the agent does and needs while it works. */
  onProgress?: (progress: ReplyProgress) => void;
  /**
   * The reply is of use only for this many minutes from now, so the message does not wait for its turn: it is refused
   * while an earlier one is being answered.
   */
  withinMinutes?: number;
  /** Ends the wait when it fires, because the bot itself is being stopped. The agent goes on working. */
  signal?: AbortSignal;
}

/** What `mlc send` exits with when the agent did not get the message. */
const NOT_DELIVERED = 3;
/** What `mlc send --wait` exits with when its time is up. */
const TIMED_OUT = 124;
/** A long turn's messages are read as JSON, with all the tools gave back. */
const MAX_BYTES = 16_000_000;
/** After this long a command that has nothing to wait for is stopped: the next message waits behind it. */
const COMMAND_MS = 60_000;
/**
 * How long `mlc send --wait` has to notice that the agent was stopped. It should end by itself then; one that does not
 * is ended, or the owner would wait for an agent that does nothing.
 */
const STOP_NOTICED_MS = 10_000;
/** The latest messages of the agent's room, among which the reply is looked for. */
const ROOM_MESSAGES = 100;
/** Where Malachite reads `@name` as addressing an agent: at an `@` that does not stand within a word or an address. */
const MENTION = /(?<![\p{Alphabetic}\p{N}_.\-@/\\])@(?=[\p{Alphabetic}\p{N}_])/gu;

/** What `mlc perm ls --json` prints, as far as it is read. */
const requestsSchema = z.array(
  z.object({ id: z.string(), agent: z.string(), resolution: z.object({ state: z.string() }) }),
);

/** What the owner is told when a button's request is not one that waits for an answer from here. */
const GONE =
  'This request can no longer be answered from here: it was answered already, or your agent or I were stopped since. Malachite shows what became of it.';
const UNREACHABLE =
  'I could not reach your agent. Check that Malachite is running and the agent is on, and MALACHITE_AGENT_ID and MALACHITE_MLC_PATH in my settings.';
const NOT_STOPPED = 'I could not stop your agent, so it goes on working. Try again, or stop it in Malachite.';
const NOTHING_SAID = 'Your agent finished without saying anything. Its room in Malachite shows what it did.';
/** What the owner is told when the bot is stopped before the agent has their message. */
const NOT_PASSED_ON = '-# I was stopped before your agent got this. Send it again once I am back.';
/** What the owner is told when the bot is stopped while the agent works. */
const LEFT_WORKING =
  '-# I was stopped, but your agent goes on working. Its answer will be in its room in Malachite.';
/** What the owner is told when the bot is stopped before anything was heard of the agent. */
const UNSURE =
  '-# I was stopped before I knew whether your agent got this. Look in its room in Malachite, and send it again if it is not there.';
/** What the owner is told when the bot is stopped once the agent has finished. */
const NOT_POSTED = "-# I was stopped before I could post your agent's answer. It is in its room in Malachite.";

/** The message that is being answered. */
interface Turn {
  /** What it is stopped by: a press on a button that was made for another message stops nothing. */
  readonly id: string;
  /** Ends the wait for the reply: when the agent was stopped and `mlc` does not notice. */
  readonly wait: AbortController;
  /** Ends everything, because the bot is being stopped. */
  readonly signal: AbortSignal | undefined;
  /** The requests that were shown for it and wait for an answer. */
  readonly open: Set<string>;
  /** Told what the agent does and needs. */
  readonly report: (progress: ReplyProgress) => void;
  /** Whether the agent was heard to work on it, so that it certainly has the message. */
  isHeard: boolean;
  /** Ends well once `mlc` has stopped the agent; undefined while nobody has asked for that, or when it failed. */
  stopping?: Promise<void>;
  /** Runs while `mlc send --wait` has to notice that the agent was stopped. */
  overdue?: NodeJS.Timeout;
}

/** What the owner is told of a message when the bot is stopped while the agent has it, or may have it. */
function leftAlone({ isHeard }: Turn, { exitCode }: ProgramOutput): string {
  if (exitCode === NOT_DELIVERED) return NOT_PASSED_ON;
  return isHeard ? LEFT_WORKING : UNSURE;
}

/**
 * The Malachite agent that writes the bot's replies. It has a shell and file tools of its own, which nothing of the
 * bot governs, so only the owner reaches it.
 *
 * A message is posted to its room with `mlc`, as from the person at the machine, and the reply is read from there.
 * Over MCP the bot acts as this very agent, which can send itself nothing.
 */
export class ReplyAgent {
  /** `mlc` as a program of the host. */
  private readonly mlc: Program;
  /** The agent takes one message at a time, so that each reply is known for what it answers. */
  private readonly inTurn: SerialQueue = serialQueue();
  /** How many messages are being answered or wait for their turn. */
  private unanswered = 0;
  /** The requests the owner was shown in full and may still answer, by their ids. */
  private readonly offered = new Map<string, Approval>();
  /** The requests an answer is on its way to. */
  private readonly answering = new Set<string>();
  /** The message the agent works on; undefined while it works on none. */
  private turn: Turn | undefined;

  /** Whether a message sent now waits until an earlier one has its reply. */
  get busy(): boolean {
    return this.unanswered > 0;
  }

  /** How long it works without a step before Discord shows that it does; undefined: as long as is usual. */
  get firstStatusMs(): number | undefined {
    return this.options.firstStatusMs;
  }

  /**
   * Says whether a request of the agent may still be answered through {@link ReplyAgent.answer}.
   *
   * @param id The request.
   * @returns Whether it may.
   */
  offers(id: string): boolean {
    return this.offered.has(id);
  }

  /**
   * Allows or denies one request of the agent, for this once. It is done only for a request that the owner was shown
   * in full, and that Malachite still lists as a pending one of this agent.
   *
   * @param userId Who answers; anyone but the owner is refused.
   * @param id The request.
   * @param allow Whether it is allowed.
   * @returns What was answered. Refuses, having done nothing, when the request is not waiting for this answer.
   */
  async answer(userId: string, id: string, allow: boolean): Promise<Approval> {
    const { access, audit } = this.options;
    access.requireOwner(userId);
    const approval = this.offered.get(id);
    if (!approval) throw new Refusal(GONE);
    if (this.answering.has(id)) throw new Refusal('This request is being answered already.');
    this.answering.add(id);
    try {
      const { stdout } = await this.succeed(this.mlc.output(['perm', 'ls', '--json']));
      const agent = bareId(this.options.agentId);
      const pending = requestsSchema
        .parse(JSON.parse(stdout))
        .some((request): boolean =>
          request.id === id && bareId(request.agent) === agent && request.resolution.state === 'pending',
        );
      if (!pending) {
        this.offered.delete(id);
        throw new Refusal('This request was answered already or is gone. Nothing was done.');
      }
      // Before it is on its way: it may count even if `mlc` then fails to say so.
      await audit.record({
        actorId: userId,
        action: allow ? 'approved' : 'denied',
        subject: approval.action,
        detail: approval.detail,
      });
      // The scope is named, so that an answer from here never allows anything a second time.
      await this.succeed(this.mlc.output(allow ? ['perm', 'allow', id, '--scope', 'once'] : ['perm', 'deny', id]));
      this.offered.delete(id);
      this.turn?.open.delete(id);
      return approval;
    } finally {
      this.answering.delete(id);
    }
  }

  /**
   * @param options How to reach the agent, and who may.
   */
  constructor(
    /** How to reach the agent, and who may. */
    private readonly options: ReplyAgentOptions,
  ) {
    this.mlc = new Program({
      command: options.command,
      commandArgs: options.commandArgs,
      env: options.env,
      set: { NO_COLOR: '1', MLC_NO_AUTOSTART: '1' },
      notStarted: 'Could not run `mlc`. Set MALACHITE_MLC_PATH to the program.',
      // `mlc` ends the wait itself; this only stops one that does not.
      timeoutMs: (options.replyMinutes + 1) * 60_000,
      maxBytes: MAX_BYTES,
      // The room is read as JSON; what is taken from it is redacted then.
      verbatimStdout: true,
    });
  }

  /**
   * Stops what the agent does for one message. What it had written by then is the answer to that message, and the
   * messages after it have their turn as usual.
   *
   * @param userId Who stops it; anyone but the owner is refused.
   * @param turnId The message, by the `turn` that was reported when it was begun.
   * @returns Whether it was stopped; false when the agent does not work on that message any more. Refuses when `mlc`
   *   could not stop it: the wait for the answer then goes on.
   */
  async stop(userId: string, turnId: string): Promise<boolean> {
    this.options.access.requireOwner(userId);
    const { turn } = this;
    if (turn?.id !== turnId) return false;
    // Pressed twice, it is stopped once.
    turn.stopping ??= this.stopAgent(turn);
    try {
      await turn.stopping;
      return true;
    } catch (error) {
      // It was done before it could be stopped.
      if (this.turn !== turn) return false;
      throw error;
    }
  }

  /**
   * Sends the agent a message of the owner and waits for its reply. An agent that is off is turned on.
   *
   * @param userId Who wrote the message; anyone but the owner is refused.
   * @param message What it is told.
   * @param options Who hears of its progress, for how long the reply is of use, and what ends the wait.
   * @returns What it answered. Rejects with a {@link StoppedError}, which has what it had written by then, when the
   *   owner stopped it, and with a {@link Refusal} that says why when there is no answer.
   */
  async ask(userId: string, message: string, options: AskOptions = {}): Promise<string> {
    this.options.access.requireOwner(userId);
    if (options.withinMinutes !== undefined && this.busy) {
      throw new Refusal(
        'An earlier message of yours is still being answered. Write to me in a channel instead: it is answered when its turn comes.',
      );
    }
    // A name after an `@` would send the message to that agent instead.
    const text = message.replace(MENTION, '\\@').trim();
    this.unanswered++;
    try {
      return await this.inTurn((): Promise<string> => this.answerTo(text, options));
    } finally {
      this.unanswered--;
    }
  }

  /** Has the agent answer a message whose turn it is. */
  private async answerTo(text: string, { onProgress, withinMinutes, signal }: AskOptions): Promise<string> {
    if (signal?.aborted) throw new Refusal(NOT_PASSED_ON);
    const minutes = withinMinutes ?? this.options.replyMinutes;
    const report = (progress: ReplyProgress): void => onProgress?.(progress);
    const turn: Turn = {
      id: randomUUID(),
      wait: new AbortController(),
      signal,
      open: new Set(),
      report,
      isHeard: false,
    };
    this.turn = turn;
    report({ kind: 'begun', turn: turn.id });
    let sent: ProgramOutput;
    try {
      sent = await this.deliver(turn, text, minutes);
    } finally {
      // From here on there is nothing left to stop.
      this.turn = undefined;
      clearTimeout(turn.overdue);
    }
    if (await this.wasStopped(turn)) throw await this.stoppedAnswer(turn, text);
    // One that ended well has an answer, whatever has happened since.
    if (signal?.aborted && sent.isError) throw new Refusal(leftAlone(turn, sent));
    if (sent.exitCode === TIMED_OUT) {
      const waited = minutes >= 60 ? `${minutes / 60} hours` : `${minutes} minutes`;
      throw new Refusal(
        `Your agent has not finished within ${waited}, so I stopped waiting. If it waits for your approval, answer with the buttons or in Malachite; its answer will be in its room there.`,
      );
    }
    await this.succeed(sent);
    let said: string;
    try {
      said = await this.written(text, false, signal);
    } catch (cause) {
      throw signal?.aborted ? new Refusal(NOT_POSTED, { cause }) : cause;
    }
    if (said === '') throw new Refusal(NOTHING_SAID);
    return said;
  }

  /** Posts the message and waits until the agent has answered it, reporting what it does meanwhile. */
  private async deliver(turn: Turn, text: string, minutes: number): Promise<ProgramOutput> {
    const { agentId, secrets = [] } = this.options;
    const over = AbortSignal.any([turn.wait.signal, ...(turn.signal ? [turn.signal] : [])]);
    const send = (): Promise<ProgramOutput> =>
      this.mlc.output(
        ['send', agentId, '-', '--wait', '--for', `${minutes}m`, '--json'],
        text,
        progressReader(agentId, secrets, (progress: ReplyProgress): void => this.note(turn, progress)),
        over,
      );
    const sent = await send();
    if (sent.exitCode !== NOT_DELIVERED) return sent;
    // A message that was not handed over never is, so it is sent again once the agent is on.
    const turnedOn = await this.mlc.output(['agent', 'on', agentId], undefined, undefined, over);
    // Unless it is not wanted any more by now.
    if (over.aborted || (await this.wasStopped(turn))) return sent;
    await this.succeed(turnedOn);
    return send();
  }

  /** Passes on what the agent does, and keeps which requests of it wait for an answer. */
  private note(turn: Turn, progress: ReplyProgress): void {
    turn.isHeard = true;
    if (progress.kind === 'approval') {
      turn.open.add(progress.id);
      // What had to be blanked out in part is not there to read, so it is not answered from here.
      if (progress.exact) this.offered.set(progress.id, progress);
    } else if (progress.kind === 'decided') {
      turn.open.delete(progress.id);
      this.offered.delete(progress.id);
    }
    turn.report(progress);
  }

  /** Has `mlc` end the agent's turn. */
  private async stopAgent(turn: Turn): Promise<void> {
    try {
      await this.succeed(this.brief(['agent', 'stop', this.options.agentId], turn.signal), NOT_STOPPED);
    } catch (error) {
      // It can be tried again.
      turn.stopping = undefined;
      throw error;
    }
    if (this.turn === turn) turn.overdue = setTimeout((): void => turn.wait.abort(), STOP_NOTICED_MS);
  }

  /** Says whether the agent was stopped in this turn, once that is known: a stop may still be on its way. */
  private async wasStopped({ stopping }: Turn): Promise<boolean> {
    if (!stopping) return false;
    // Whoever pressed Stop is told why it failed.
    return stopping.then(
      (): boolean => true,
      (): boolean => false,
    );
  }

  /** What a turn that was stopped leaves: the text the agent had written, and no request that can be answered. */
  private async stoppedAnswer(turn: Turn, text: string): Promise<StoppedError> {
    for (const id of turn.open) {
      this.offered.delete(id);
      turn.report({ kind: 'withdrawn', id });
    }
    try {
      return new StoppedError(await this.written(text, true, turn.signal));
    } catch (cause) {
      return new StoppedError('', { cause });
    }
  }

  /** What the agent wrote after the message, as its room has it; empty for nothing. */
  private async written(asked: string, stopped: boolean, signal: AbortSignal | undefined): Promise<string> {
    const { agentId, secrets = [] } = this.options;
    const { stdout } = await this.succeed(
      this.brief(['tail', agentId, '--json', '-n', String(ROOM_MESSAGES)], signal),
    );
    return repliesIn(stdout, { agentId, asked, stopped, secrets });
  }

  /** Runs a command of `mlc` that has nothing to wait for. */
  private brief(args: readonly string[], signal?: AbortSignal): Promise<ProgramOutput> {
    const late = AbortSignal.timeout(COMMAND_MS);
    return this.mlc.output(args, undefined, undefined, signal ? AbortSignal.any([signal, late]) : late);
  }

  /** The output of a run that must work. What `mlc` said names local paths, so it is for the log alone. */
  private async succeed(
    run: ProgramOutput | Promise<ProgramOutput>,
    otherwise: string = UNREACHABLE,
  ): Promise<ProgramOutput> {
    const output = await run;
    if (!output.isError) return output;
    throw new MalachiteError(otherwise, { cause: new Error(output.text) });
  }
}
