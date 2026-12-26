import { z } from 'zod';
import type { AccessList } from '../access';
import { unposted } from '../agentChannels/replies';
import { Refusal } from '../refusal';
import { type SerialQueue, serialQueue } from '../serialQueue';
import { MalachiteError } from './client';
import { Program, type ProgramOutput } from './program';
import { redactSecrets } from './redact';
import type { RoomMessage } from './replies';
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
  access: Pick<AccessList, 'require'>;
  /** The bot's own keys. They are blanked out of what the agent says. */
  secrets?: readonly string[];
  /** How long it has for one reply. */
  replyMinutes: number;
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
}

/** What `mlc send` exits with when the agent did not get the message. */
const NOT_DELIVERED = 3;
/** What `mlc send --wait` exits with when its time is up. */
const TIMED_OUT = 124;
/** A long turn's messages are read as JSON, with all the tools gave back. */
const MAX_BYTES = 16_000_000;
/** The latest messages of the agent's room, among which the reply is looked for. */
const ROOM_MESSAGES = 100;
/** Where Malachite reads `@name` as addressing an agent: at an `@` that does not stand within a word or an address. */
const MENTION = /(?<![\p{Alphabetic}\p{N}_.\-@/\\])@(?=[\p{Alphabetic}\p{N}_])/gu;
/** The author under which the agent's own messages are picked out of its room. */
const ITSELF = 'itself';

/** What `mlc tail --json` prints, as far as it is read. */
const roomSchema = z.array(
  z.object({
    id: z.string().min(1),
    author: z.object({ type: z.string(), id: z.string().optional() }),
    parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    status: z.object({ state: z.enum(['streaming', 'complete', 'failed', 'cancelled']) }),
  }),
);

type Message = z.infer<typeof roomSchema>[number];

/** What `mlc perm ls --json` prints, as far as it is read. */
const requestsSchema = z.array(
  z.object({ id: z.string(), agent: z.string(), resolution: z.object({ state: z.string() }) }),
);

/** What the owner is told when a button's request is not one that waits for an answer from here. */
const GONE =
  'This request can no longer be answered from here: it was answered already, or the bot was restarted. Look in Malachite.';

/** The text of a message, without what the agent thought and did. */
function textOf({ parts }: Message, between: string): string {
  return parts
    .flatMap((part: Message['parts'][number]): string | string[] => (part.type === 'text' && part.text) || [])
    .join(between);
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

  /** Whether a message sent now waits until an earlier one has its reply. */
  get busy(): boolean {
    return this.unanswered > 0;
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
    this.options.access.require(userId, 'owner');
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
      // The scope is named, so that an answer from here never allows anything a second time.
      await this.succeed(this.mlc.output(allow ? ['perm', 'allow', id, '--scope', 'once'] : ['perm', 'deny', id]));
      this.offered.delete(id);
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
   * Sends the agent a message of the owner and waits for its reply. An agent that is off is turned on.
   *
   * @param userId Who wrote the message; anyone but the owner is refused.
   * @param message What it is told.
   * @param options Who hears of its progress, and for how long the reply is of use.
   * @returns What it answered.
   */
  async ask(userId: string, message: string, { onProgress, withinMinutes }: AskOptions = {}): Promise<string> {
    this.options.access.require(userId, 'owner');
    if (withinMinutes !== undefined && this.busy) {
      throw new Refusal(
        'An earlier message of yours is still being answered. Write to me in a channel instead: it is answered when its turn comes.',
      );
    }
    // A name after an `@` would send the message to that agent instead.
    const text = message.replace(MENTION, '\\@').trim();
    this.unanswered++;
    try {
      return await this.inTurn(async (): Promise<string> => {
        await this.deliver(text, withinMinutes ?? this.options.replyMinutes, onProgress);
        return this.replyTo(text);
      });
    } finally {
      this.unanswered--;
    }
  }

  /** Posts the message and waits until the agent has answered it, reporting what it does meanwhile. */
  private async deliver(text: string, minutes: number, onProgress: AskOptions['onProgress']): Promise<void> {
    const { agentId, secrets = [] } = this.options;
    const send = (): Promise<ProgramOutput> =>
      this.mlc.output(
        ['send', agentId, '-', '--wait', '--for', `${minutes}m`, '--json'],
        text,
        progressReader(agentId, secrets, (progress: ReplyProgress): void => {
          // What had to be blanked out in part is not there to read, so it is not answered from here.
          if (progress.kind === 'approval' && progress.exact) this.offered.set(progress.id, progress);
          if (progress.kind === 'decided') this.offered.delete(progress.id);
          onProgress?.(progress);
        }),
      );
    let sent = await send();
    if (sent.exitCode === NOT_DELIVERED) {
      // A message that was not handed over never is, so it is sent again once the agent is on.
      await this.succeed(this.mlc.output(['agent', 'on', agentId]));
      sent = await send();
    }
    if (sent.exitCode === TIMED_OUT) {
      const waited = minutes >= 60 ? `${minutes / 60} hours` : `${minutes} minutes`;
      throw new Refusal(
        `The agent has not finished within ${waited}. If it waits for your approval, answer with the buttons or in Malachite; its answer is in its room there.`,
      );
    }
    await this.succeed(Promise.resolve(sent));
  }

  /** What the agent wrote after the message, as its room has it. */
  private async replyTo(text: string): Promise<string> {
    const { agentId, secrets = [] } = this.options;
    const { stdout } = await this.succeed(
      this.mlc.output(['tail', agentId, '--json', '-n', String(ROOM_MESSAGES)]),
    );
    const room = roomSchema.parse(JSON.parse(stdout));
    const asked = room.findLast(
      (message: Message): boolean => message.author.type === 'human' && textOf(message, '\n') === text,
    );
    if (!asked) throw new MalachiteError("The message is not in the agent's room. Look there for the answer.");
    const messages = room.map((message: Message): RoomMessage => ({
      id: message.id,
      author:
        message.author.type === 'agent' && bareId(message.author.id ?? '') === bareId(agentId) ? ITSELF : 'another',
      state: message.status.state === 'streaming' ? 'in progress' : message.status.state,
      body: textOf(message, '\n\n'),
    }));
    const replies = unposted(messages, ITSELF, asked.id);
    if (!replies.length) throw new Refusal('The agent finished without saying anything. Look at its room in Malachite.');
    return redactSecrets(replies.map((reply): string => reply.text).join('\n\n'), secrets);
  }

  /** The output of a run that must work. What `mlc` said names local paths, so it is for the log alone. */
  private async succeed(run: Promise<ProgramOutput>): Promise<ProgramOutput> {
    const output = await run;
    if (!output.isError) return output;
    throw new MalachiteError(
      'Could not reach the agent through `mlc`. Check that Malachite is running and the agent is on, and MALACHITE_AGENT_ID and MALACHITE_MLC_PATH.',
      { cause: new Error(output.text) },
    );
  }
}
