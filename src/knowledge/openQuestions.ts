import { randomUUID } from 'node:crypto';

/** How long a question that was asked back waits for its answer, and how long it is known what came of it. */
export const QUESTION_MINUTES = 15;
const QUESTION_MS = QUESTION_MINUTES * 60_000;

/** How far a question is. */
type Stage<T, R> =
  /** It waits for its answer. */
  | { readonly kind: 'open'; readonly about: T }
  /** It has its answer, and what that asks for is being done. */
  | { readonly kind: 'at-work'; readonly about: T }
  /** It is done, and this came of it. */
  | { readonly kind: 'settled'; readonly outcome: R };

/** What an answer finds: what the question is about, what came of an earlier answer, or why it counts for nothing. */
export type Answered<T, R> =
  | Extract<Stage<T, R>, { kind: 'open' | 'settled' }>
  /** An earlier answer is still at work, such as that of a button that was pressed twice. */
  | { readonly kind: 'at-work' }
  /** It was asked too long ago, or before the bot started. */
  | { readonly kind: 'too-late' }
  /** Somebody else was asked. */
  | { readonly kind: 'not-yours' };

/** A question that was asked back. */
interface Question<T, R> {
  /** Who alone may answer it. */
  readonly userId: string;
  /** How far it is, with what is needed from there on. */
  readonly stage: Stage<T, R>;
  /** When it is forgotten, in milliseconds since 1970: never while an answer is at work. */
  readonly until: number;
  /** Forgets it then; none while an answer is at work. */
  readonly timer?: NodeJS.Timeout;
}

/**
 * The questions the bot has asked back, each for one person, and what came of them. They are kept in memory only.
 * Whoever takes an answer that finds its question open ends with `settle` or `reopen`.
 */
export class OpenQuestions<T, R> {
  /** The questions, by what names them on their buttons. */
  private readonly questions = new Map<string, Question<T, R>>();

  /**
   * @param now The clock, in milliseconds.
   */
  constructor(
    /** The clock, in milliseconds. */
    private readonly now: () => number,
  ) {}

  /**
   * Keeps a question until it is answered.
   *
   * @param userId Who alone may answer it.
   * @param about What it is about.
   * @returns What names it on its buttons.
   */
  ask(userId: string, about: T): string {
    const id = randomUUID();
    this.keep(id, userId, { kind: 'open', about });
    return id;
  }

  /**
   * Takes an answer. Only the first one finds the question open.
   *
   * @param userId Who answers.
   * @param id What names the question.
   * @returns What it is about, what came of an earlier answer, or why this one does not count.
   */
  answer(userId: string, id: string): Answered<T, R> {
    const question = this.questions.get(id);
    if (!question || question.until <= this.now()) return { kind: 'too-late' };
    if (question.userId !== userId) return { kind: 'not-yours' };
    const { stage, timer } = question;
    if (stage.kind !== 'open') return stage.kind === 'settled' ? stage : { kind: 'at-work' };
    // It is not forgotten under the hands of whoever does what the answer asks for.
    clearTimeout(timer);
    this.questions.set(id, { userId, stage: { kind: 'at-work', about: stage.about }, until: Infinity });
    return stage;
  }

  /**
   * Keeps what came of an answer, to show it again when it did not reach whoever answered.
   *
   * @param id What names the question.
   * @param outcome What came of it.
   */
  settle(id: string, outcome: R): void {
    const question = this.questions.get(id);
    if (question?.stage.kind === 'at-work') this.keep(id, question.userId, { kind: 'settled', outcome });
  }

  /**
   * Lets a question be answered again, because what the answer asked for could not be done.
   *
   * @param id What names the question.
   */
  reopen(id: string): void {
    const question = this.questions.get(id);
    if (question?.stage.kind === 'at-work') this.keep(id, question.userId, { kind: 'open', about: question.stage.about });
  }

  /** Keeps a question for the full time from now on. */
  private keep(id: string, userId: string, stage: Stage<T, R>): void {
    // What somebody wrote is kept no longer than it can be used. This does not keep the program from ending.
    const timer = setTimeout((): boolean => this.questions.delete(id), QUESTION_MS).unref();
    this.questions.set(id, { userId, stage, until: this.now() + QUESTION_MS, timer });
  }
}
