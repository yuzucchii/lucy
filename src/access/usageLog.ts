import { estimateTokens } from '../context/tokens';
import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  type ChatMessage,
  type Complete,
  type CompletionOptions,
  type ModelReply,
  StoppedError,
  type TokenUsage,
} from '../llm/gateway';
import {
  addUsageTokens,
  countQuestion,
  getUsageOf,
  getUsageSince,
  getUsageTotalOf,
  removeUsageOf,
  type UsageDay,
} from '../models/usageDay';
import { Refusal } from '../refusal';
import { dayOf, nextMidnight } from '../time';
import type { AccessList } from './accessList';
import type { Actor } from './standing';

/** What usage is counted with. */
export interface UsageLogOptions {
  /** Says how many questions a day someone may ask. */
  readonly access: Pick<AccessList, 'standing' | 'require'>;
  /** The time zone in which a day begins and ends, such as `Europe/Berlin`. */
  readonly timeZone: string;
  /** The clock, in milliseconds; the system's when absent. */
  readonly now?: () => number;
  /** Told, for the log, when tokens could not be booked. */
  readonly onError: (message: string, error: unknown) => void;
}

/** What someone has used today. */
export interface UsageToday {
  /** How many questions they asked. */
  readonly questions: number;
  /** The most they may ask in a day; null for no limit. */
  readonly dailyQuestions: number | null;
  /** How many tokens the model read for them. */
  readonly promptTokens: number;
  /** How many tokens the model wrote for them. */
  readonly completionTokens: number;
  /** When the count starts over, in milliseconds since 1970. */
  readonly resetsAt: number;
}

/** What is counted for someone. */
export interface CountedUsage {
  /** How many questions they asked. */
  readonly questions: number;
  /** When the first day began for which something is counted, in milliseconds since 1970. */
  readonly since: number;
}

/** What came of forgetting what someone used. */
export interface ForgottenUsage {
  /** How many days were forgotten. */
  readonly days: number;
  /** When the day is over for which something stays counted, in milliseconds since 1970; undefined when nothing does. */
  readonly countedUntil: number | undefined;
}

/** What the model was given to read, as text. Pictures are not in it: how many tokens one takes is the model's to say. */
function readBy(messages: readonly ChatMessage[], { tools = [] }: CompletionOptions): string {
  const said = messages.map((message: ChatMessage): string =>
    message.role === 'assistant' && message.tool_calls
      ? `${message.content}\n${JSON.stringify(message.tool_calls)}`
      : message.content,
  );
  return [...said, ...(tools.length ? [JSON.stringify(tools)] : [])].join('\n');
}

/** What the model wrote, as text. */
function writtenIn({ content, toolCalls }: ModelReply): string {
  return toolCalls.length ? `${content}\n${JSON.stringify(toolCalls)}` : content;
}

/** Says that the questions somebody may ask in a day are used up, and when it goes on. */
function usedUp(limit: number | null, resetsAt: number): Refusal {
  const allowed = limit === 1 ? 'one question a day, and it is' : `${limit} questions a day, and they are`;
  const goesOn = Math.floor(resetsAt / 1000);
  return new Refusal(`You may ask me ${allowed} used up for today. Ask me again <t:${goesOn}:R>.`);
}

/** Counts what each person asks and what the model takes for it, by the day in the bot's time zone. */
export class UsageLog {
  private readonly now: () => number;

  /**
   * @param database Where it is counted.
   * @param options The limits, the time zone, the clock and the log.
   */
  constructor(
    /** Where it is counted. */
    private readonly database: Database,
    /** The limits, the time zone, the clock and the log. */
    private readonly options: UsageLogOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Counts a question that is about to be answered.
   *
   * @param actor Who asks.
   * @returns Once it is counted. Rejects with a {@link Refusal} that says when it goes on when they have asked as many
   *   today as they may; that one is not counted.
   */
  async begin(actor: Actor): Promise<void> {
    const { access, timeZone } = this.options;
    access.require(actor, 'chat');
    const limit = access.standing(actor)?.dailyQuestions ?? null;
    const now = this.now();
    const day = dayOf(now, timeZone);
    const { counted } = await this.database.run((db: Prisma.TransactionClient) =>
      countQuestion(db, { userId: actor.id, day, limit }),
    );
    if (!counted) throw usedUp(limit, nextMidnight(now, timeZone));
  }

  /**
   * Refuses whoever has asked as many questions today as they may, without counting one: for what is worth its work
   * only when an answer follows. That one is still to be counted with {@link begin}, right before the model is asked.
   *
   * @param actor Who asks.
   * @returns Nothing. Rejects as `begin` would.
   */
  async require(actor: Actor): Promise<void> {
    this.options.access.require(actor, 'chat');
    const { questions, dailyQuestions, resetsAt } = await this.today(actor);
    if (dailyQuestions !== null && questions >= dailyQuestions) throw usedUp(dailyQuestions, resetsAt);
  }

  /**
   * Books what the model takes to a person, for every call that gives an answer or is stopped on the way to one. The
   * answer does not wait for it, and one that cannot be booked is given all the same.
   *
   * @param userId Whom the calls are made for.
   * @param complete What asks the model.
   * @returns The same, with its tokens booked.
   */
  meter(userId: string, complete: Complete): Complete {
    return async (messages: ChatMessage[], options: CompletionOptions = {}): Promise<ModelReply> => {
      // The day it is asked on, also when the answer comes after midnight: the question counts for that one too.
      const day = dayOf(this.now(), this.options.timeZone);
      // The caller goes on with its list while the model writes.
      const read = readBy(messages, options);
      const estimate = (written: string): TokenUsage => ({
        prompt: estimateTokens(read),
        completion: estimateTokens(written),
      });
      try {
        const reply = await complete(messages, options);
        this.book(userId, day, reply.usage ?? estimate(writtenIn(reply)));
        return reply;
      } catch (error) {
        if (error instanceof StoppedError) this.book(userId, day, estimate(error.text));
        throw error;
      }
    };
  }

  /**
   * Says what someone has used today.
   *
   * @param actor The person and their roles, which decide the limit.
   * @returns It.
   */
  async today(actor: Actor): Promise<UsageToday> {
    const { access, timeZone } = this.options;
    const now = this.now();
    const used = await this.database.run((db: Prisma.TransactionClient) =>
      getUsageOf(db, { userId: actor.id, day: dayOf(now, timeZone) }),
    );
    return {
      questions: used?.questions ?? 0,
      dailyQuestions: access.standing(actor)?.dailyQuestions ?? null,
      promptTokens: used?.promptTokens ?? 0,
      completionTokens: used?.completionTokens ?? 0,
      resetsAt: nextMidnight(now, timeZone),
    };
  }

  /**
   * Lists what everybody used in the last days.
   *
   * @param days How many days, today included.
   * @returns The usage, by day and then by person.
   */
  async since(days: number): Promise<UsageDay[]> {
    const today = Temporal.PlainDate.from(dayOf(this.now(), this.options.timeZone));
    const day = today.subtract({ days: days - 1 }).toString();
    return this.database.run((db: Prisma.TransactionClient) => getUsageSince(db, { day }));
  }

  /**
   * Says what is counted for someone, on whatever day.
   *
   * @param userId The person.
   * @returns It, or undefined when nothing is.
   */
  async countedFor(userId: string): Promise<CountedUsage | undefined> {
    const total = await this.database.run((db: Prisma.TransactionClient) => getUsageTotalOf(db, { userId }));
    if (!total) return undefined;
    const began = Temporal.PlainDate.from(total.firstDay).toZonedDateTime(this.options.timeZone);
    return { questions: total.questions, since: began.epochMilliseconds };
  }

  /**
   * Forgets what someone used before today. What they used today stays: a daily limit would start over otherwise.
   *
   * @param userId The person.
   * @returns How many days were forgotten, and until when what stays is needed.
   */
  async forget(userId: string): Promise<ForgottenUsage> {
    const { timeZone } = this.options;
    const now = this.now();
    const day = dayOf(now, timeZone);
    return this.database.transaction(async (db: Prisma.TransactionClient): Promise<ForgottenUsage> => {
      const days = await removeUsageOf(db, { userId, before: day });
      const today = await getUsageOf(db, { userId, day });
      return { days, countedUntil: today && nextMidnight(now, timeZone) };
    });
  }

  /** Adds tokens to someone's day. */
  private book(userId: string, day: string, { prompt, completion }: TokenUsage): void {
    this.database
      .run((db: Prisma.TransactionClient) =>
        addUsageTokens(db, { userId, day, promptTokens: prompt, completionTokens: completion }),
      )
      .catch((error: unknown): void =>
        this.options.onError(`Could not book the tokens used for Discord user ${userId}:`, error),
      );
  }
}
