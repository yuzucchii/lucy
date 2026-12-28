import type { AnswerHooks } from '../answer';
import { estimateTokens } from '../context/tokens';
import {
  type ChatMessage,
  type Complete,
  GatewayError,
  type ModelReply,
  type ModelToolCall,
  type ReasoningEffort,
  StoppedError,
  type TokenUsage,
  type ToolDefinition,
} from '../llm/gateway';
import { Refusal } from '../refusal';
import { addUsage } from '../tools/addUsage';
import { describeResult, readArguments } from '../tools/modelCall';
import { type OwnTools, runOwnTool, statusOf } from '../tools/ownTools';
import { THINK_TOOL } from '../tools/think';
import type { OwnTool } from '../tools/tool';
import { ToolBudget, type ToolLoopLimits } from '../tools/toolBudget';
import { untilStopped } from '../tools/untilStopped';
import { type DiscoveredTool, MalachiteError, type ToolArguments, type ToolResult } from './client';
import type { Verdict } from './cliPolicy';
import type { PreparedPush } from './push';

export type { ToolLoopLimits } from '../tools/toolBudget';

/** A tool call with arguments that were read. */
export interface ProposedCall {
  /** The tool. */
  tool: string;
  /** Its arguments. */
  args: ToolArguments;
}

/** A call that has been held for confirmation. */
export interface HeldCall {
  /** What confirms it. */
  id: string;
  /** For a push, what was prepared for it and will be pushed. */
  push?: PreparedPush;
}

/** A call that was run. */
export interface RanCall {
  /** What was run. */
  call: ProposedCall;
  /** Whether it reported an error. */
  failed: boolean;
}

/** What the model said when it stopped, and the call it waits for when it needs the owner. */
export interface LoopTurn {
  /** Its text; may be empty when a call waits, the model failed or it was stopped. */
  text: string;
  /** The call held for confirmation. */
  pending?: HeldCall & { call: ProposedCall };
  /** The model failed after calls had run: why, and what had run by then. */
  unfinished?: { error: GatewayError; ran: readonly RanCall[] };
  /** Whoever waited for it stopped it: its text is what was written by then, and this is what had run. */
  stopped?: { ran: readonly RanCall[] };
  /** What all turns of the request took so far, those before a confirmation included. Absent when none of them said. */
  usage?: TokenUsage;
  /** How many calls were run or held in all these turns. Absent when there was none. */
  calls?: number;
}

/**
 * Goes on once a held call has run. From then on the model has the bot's own tools given here, with what may be read by
 * then, and no longer those it began with: it can be minutes until somebody confirms. What follows is told to the hooks
 * given here, and to nobody when there are none: the message that asked is long answered by then.
 */
export type ResumeLoop = (result: ToolResult, own: OwnTools | undefined, hooks?: AnswerHooks) => Promise<LoopTurn>;

/** What the loop asks, runs and asks the owner with. Its hooks count until a call waits for the owner. */
export interface ToolLoopOptions extends AnswerHooks {
  /** Asks the model. */
  complete: Complete;
  /** Everything Malachite offers. */
  tools: readonly DiscoveredTool[];
  /**
   * The bot's own tools, until a call waits for the owner. One of them takes the place of a tool of Malachite with the
   * same name.
   */
  own?: OwnTools;
  /** How long the model may think once it has used Malachite or asked for time to think. */
  reasoningEffort: ReasoningEffort;
  /** The model that goes on once the usual one has asked for time to think; the usual one when absent. */
  deepModel?: string;
  /** Whether the question is thought through from the start, as if the model had asked for that already. */
  deep?: boolean;
  /** How far it may go. */
  limits: ToolLoopLimits;
  /** Says of each call whether it runs, needs the owner or is refused. */
  judge: (call: ProposedCall) => Verdict;
  /** Runs a call that only reads. */
  read: (call: ProposedCall) => Promise<ToolResult>;
  /** Holds any other call for the owner; `resume` goes on once it has run. Refuses what cannot be held. */
  propose: (call: ProposedCall, resume: ResumeLoop) => Promise<HeldCall>;
  /** Told the text of the current turn so far, as the model writes it; it starts over with each turn. */
  onText?: (text: string) => void;
}

const OUT_OF_STEPS = 'I reached the limit of tool use for one request. Ask again and I will go on from here.';

/** What is to be done about a call of the model. */
type Step =
  /** It cannot be run: the model is told why. */
  | { kind: 'unusable'; text: string }
  /** It may not be run: the model is told why. */
  | { kind: 'refused'; text: string }
  /** One of the bot's own tools runs it. */
  | { kind: 'own'; call: ProposedCall; tool: OwnTool; own: OwnTools }
  /** It only reads, and Malachite runs it. */
  | { kind: 'read'; call: ProposedCall }
  /** It waits for the owner. */
  | { kind: 'confirm'; call: ProposedCall };

/** A call that is answered without the owner. */
type FreeStep = Exclude<Step, { kind: 'confirm' }>;

/** What came of a call that was dealt with without the owner. */
interface Outcome {
  /** What the model is told. */
  text: string;
  /** The call, when it was run. */
  ran?: RanCall;
}

/** What the model is told of one of its calls. */
interface CallAnswer {
  /** The call. */
  id: string;
  /** All that there is to say. */
  text: string;
}

/** What the line takes under which the model is told the result of a tool. */
function headTokens(tool: string): number {
  return estimateTokens(describeResult(tool, { text: '', isError: false }));
}

/** What the model may call. */
interface Offer {
  /** The bot's own tools, and what they are used for. */
  own?: OwnTools;
  /** The same tools by their names. */
  ownTools: ReadonlyMap<string, OwnTool>;
  /** The names of those of Malachite. */
  malachite: ReadonlySet<string>;
  /** All of them as the model is told. */
  definitions: readonly ToolDefinition[];
}

/** Puts together what the model may call. */
function offerOf(tools: readonly DiscoveredTool[], own: OwnTools | undefined): Offer {
  const ownTools = new Map(own?.tools.map((tool: OwnTool): [string, OwnTool] => [tool.definition.name, tool]));
  const others = tools.filter((tool: DiscoveredTool): boolean => !ownTools.has(tool.name));
  const all = [...[...ownTools.values()].map((tool: OwnTool): DiscoveredTool => tool.definition), ...others];
  return {
    own,
    ownTools,
    malachite: new Set(others.map((tool: DiscoveredTool): string => tool.name)),
    definitions: all.map(
      ({ name, description, inputSchema }: DiscoveredTool): ToolDefinition => ({
        name,
        description,
        parameters: inputSchema,
      }),
    ),
  };
}

/** One request on its way through the turns of the model and the calls it makes. */
class ToolLoop {
  /** What may be called now: what whoever asked may use, then what whoever confirmed may. */
  private offer: Offer;
  private readonly conversation: ChatMessage[];
  /** Calls of the model that have no answer yet. */
  private readonly queue: ModelToolCall[] = [];
  private readonly ran: RanCall[] = [];
  private readonly budget: ToolBudget;
  private said = '';
  private usage?: TokenUsage;
  private calls = 0;
  /** Whether the model may think longer from here on. */
  private thinks: boolean;
  /** Whether that is for the question itself, which is what the deep model is for, and not for a tool of Malachite. */
  private deep: boolean;
  /** Who is told of what happens now, and may end it: whoever asked, then whoever confirmed. */
  private hooks: AnswerHooks;

  constructor(
    messages: readonly ChatMessage[],
    private readonly options: ToolLoopOptions,
  ) {
    const { own, tools, limits, deep = false } = options;
    this.hooks = options;
    this.thinks = deep;
    this.deep = deep;
    this.offer = offerOf(tools, own);
    this.conversation = [...messages];
    this.budget = new ToolBudget(limits);
  }

  /** Goes on until the model has answered, a call waits for the owner or whoever waits for it stops it. */
  async advance(): Promise<LoopTurn> {
    try {
      return await this.takeTurns();
    } catch (error) {
      if (!(error instanceof StoppedError)) throw error;
      return this.turn({ text: error.text, stopped: { ran: [...this.ran] } });
    }
  }

  private async takeTurns(): Promise<LoopTurn> {
    for (;;) {
      const waiting = await this.answerCalls();
      if (waiting) return waiting;

      const last = this.budget.mustAnswer;
      let reply: ModelReply;
      try {
        reply = await this.ask(last);
      } catch (error) {
        if (!(error instanceof GatewayError) || !this.ran.length) throw error;
        return this.turn({ text: '', unfinished: { error, ran: [...this.ran] } });
      }
      this.budget.countStep();
      this.usage = addUsage(this.usage, reply.usage);
      this.said = reply.content;
      this.throwIfStopped();
      if (!reply.toolCalls.length) return this.turn({ text: reply.content });
      if (last) return this.turn({ text: reply.content || OUT_OF_STEPS });
      this.conversation.push(reply.message);
      this.queue.push(...reply.toolCalls);
    }
  }

  private ask(last: boolean): Promise<ModelReply> {
    this.throwIfStopped();
    const { complete, reasoningEffort, deepModel } = this.options;
    const { onText, signal } = this.hooks;
    return complete([...this.conversation], {
      tools: this.offer.definitions,
      toolChoice: last ? 'none' : 'auto',
      // As quick as plain chat: only a request that turns out to need it is thought about.
      reasoningEffort: this.thinks ? reasoningEffort : undefined,
      model: this.deep ? deepModel : undefined,
      onText,
      signal,
    });
  }

  /** Deals with the calls in the queue. One that waits for the owner ends the turn; those behind it stay there. */
  private async answerCalls(): Promise<LoopTurn | undefined> {
    while (this.queue.length) {
      // Here, right before calls begin: a stop can also come between the end of the last ones and this.
      this.throwIfStopped();
      const free = this.takeFree();
      if (free.length) {
        await this.runTogether(free);
        continue;
      }
      const turn = await this.proposeNext();
      if (turn) return turn;
    }
    return undefined;
  }

  /**
   * Takes the calls before the first that needs the owner out of the queue: as many as there is room for, when each
   * gives the least worth fetching.
   */
  private takeFree(): { id: string; step: FreeStep }[] {
    const free: { id: string; step: FreeStep }[] = [];
    for (let next = this.queue[0]; next; next = this.queue[0]) {
      if (free.length && !this.budget.holds(free.length + 1)) break;
      const step = this.plan(next);
      if (step.kind === 'confirm') break;
      this.queue.shift();
      if (step.kind !== 'unusable') this.countCall();
      if (this.offer.malachite.has(next.name)) this.thinks = true;
      free.push({ id: next.id, step });
    }
    return free;
  }

  /** What to do about a call. Changes nothing. */
  private plan({ name, arguments: written }: ModelToolCall): Step {
    const { own, ownTools, malachite } = this.offer;
    const tool = ownTools.get(name);
    if (!tool && !malachite.has(name)) {
      return { kind: 'unusable', text: `There is no tool called \`${name}\`.` };
    }
    const read = readArguments(written);
    if ('problem' in read) return { kind: 'unusable', text: read.problem };
    if (this.budget.spent) return { kind: 'unusable', text: 'Not run: the limit of tool use for this request is reached.' };
    const call: ProposedCall = { tool: name, args: read.args };
    if (own && tool) return { kind: 'own', call, tool, own };
    const verdict = this.options.judge(call);
    if (verdict.kind === 'refused') return { kind: 'refused', text: `Not run: ${verdict.reason}` };
    return { kind: verdict.kind, call };
  }

  /** Runs calls at the same time, and answers them in their order. */
  private async runTogether(free: readonly { id: string; step: FreeStep }[]): Promise<void> {
    const status = free.flatMap(({ step }: { step: FreeStep }): string[] => {
      if (step.kind === 'own') return [statusOf(step.tool, step.call.args, step.own)];
      return step.kind === 'read' ? [`using \`${step.call.tool}\``] : [];
    });
    // A status quotes what the model wrote, which can have line breaks in it.
    if (status.length) this.hooks.onStatus?.(status.join(', ').replace(/\s+/g, ' '));
    const room = this.budget.share(free.length);
    const work = Promise.all(free.map(({ step }: { step: FreeStep }): Promise<Outcome> => this.run(step, room)));
    let outcomes: Outcome[];
    try {
      outcomes = await untilStopped(work, this.hooks.signal);
    } catch (cause) {
      this.throwIfStopped(cause);
      throw cause;
    }
    this.ran.push(...outcomes.flatMap(({ ran }: Outcome): RanCall[] => (ran ? [ran] : [])));
    this.answer(outcomes.map(({ text }: Outcome, index: number): CallAnswer => ({ id: free[index].id, text })));
  }

  /** Runs a call, or says why it is not run. What the model is told of it is cut when it takes more than `room`. */
  private async run(step: FreeStep, room: number): Promise<Outcome> {
    // Starting the call before this one may have been what stopped the request.
    this.throwIfStopped();
    if (step.kind === 'unusable' || step.kind === 'refused') return { text: step.text };
    const { call } = step;
    const result = await (step.kind === 'own'
      ? runOwnTool(step.tool, call.args, step.own, { room: room - headTokens(call.tool), signal: this.hooks.signal })
      : this.read(call));
    if (step.kind === 'own' && call.tool === THINK_TOOL && !result.isError) {
      this.thinks = true;
      this.deep = true;
      // The app's own words, which the model is to follow: not told as data. Nothing was done that anyone could take
      // for undone, so it is no call that ran.
      return { text: result.text };
    }
    return { text: describeResult(call.tool, result), ran: { call, failed: result.isError } };
  }

  private async read(call: ProposedCall): Promise<ToolResult> {
    try {
      return await this.options.read(call);
    } catch (error) {
      if (!(error instanceof MalachiteError)) throw error;
      return { text: error.message, isError: true };
    }
  }

  /** Holds the next call for the owner. When it cannot be held the model hears why, as of any call that failed. */
  private async proposeNext(): Promise<LoopTurn | undefined> {
    const [next] = this.queue;
    const step = this.plan(next);
    if (step.kind !== 'confirm') return undefined;
    const { call } = step;
    this.queue.shift();
    this.countCall();
    this.thinks = true;
    const resume = (result: ToolResult, own: OwnTools | undefined, hooks: AnswerHooks = {}): Promise<LoopTurn> => {
      this.hooks = hooks;
      this.offer = offerOf(this.options.tools, own);
      this.ran.push({ call, failed: result.isError });
      this.answer([{ id: next.id, text: describeResult(call.tool, result) }]);
      return this.advance();
    };
    let held: HeldCall;
    try {
      // One that is held after a stop is shown to nobody, and expires.
      held = await untilStopped(this.options.propose(call, resume), this.hooks.signal);
    } catch (error) {
      this.throwIfStopped(error);
      if (!(error instanceof Refusal)) throw error;
      this.answer([{ id: next.id, text: describeResult(call.tool, { text: error.message, isError: true }) }]);
      return undefined;
    }
    const text = this.said;
    // Sent once, not again if another call of the same turn waits.
    this.said = '';
    return this.turn({ text, pending: { ...held, call } });
  }

  /** Tells the model what came of calls that ran at the same time, as much of it as there is room for. */
  private answer(answers: readonly CallAnswer[]): void {
    const contents = this.budget.fit(answers.map(({ text }: CallAnswer): string => text));
    for (const [index, { id }] of answers.entries()) {
      this.conversation.push({ role: 'tool', tool_call_id: id, content: contents[index] });
    }
  }

  private countCall(): void {
    this.calls++;
    this.budget.countCall();
  }

  private turn(turn: LoopTurn): LoopTurn {
    const { usage, calls } = this;
    return { ...turn, ...(usage && { usage }), ...(calls && { calls }) };
  }

  /** Ends the request once it is no longer wanted. */
  private throwIfStopped(cause: unknown = this.hooks.signal?.reason): void {
    if (this.hooks.signal?.aborted) throw new StoppedError(this.said, { cause });
  }
}

/**
 * Lets the model use tools until it answers, needs the owner, or reaches a limit. When the model fails once calls
 * have run, the turn says which instead of throwing, so that nobody takes them for undone and asks again.
 *
 * @param messages The prompt.
 * @param options The model, the tools, the limits, what runs the calls, and who is told of it meanwhile.
 * @returns What it said, with the call that waits for the owner if one does. Once its signal has fired, what it had
 *   said by then.
 */
export function runToolLoop(messages: readonly ChatMessage[], options: ToolLoopOptions): Promise<LoopTurn> {
  return new ToolLoop(messages, options).advance();
}
