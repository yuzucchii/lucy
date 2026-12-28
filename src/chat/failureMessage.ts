import { GatewayError, type GatewayErrorKind } from '../llm/gateway';

/** What a failure means for whoever asked. */
interface Explanation {
  /** What happened. */
  what: string;
  /** What anyone can do about it. */
  everyone: string;
  /** What the owner of the bot can do, who has its settings and its log. */
  owner: string;
  /** Whether the same question may be answered when it is asked again. */
  again: boolean;
}

const EXPLANATIONS: Readonly<Record<GatewayErrorKind, Explanation>> = {
  'no-credit': {
    what: "I can't answer right now: the credit for my model is used up.",
    everyone: 'Only the owner of this bot can top it up.',
    owner: 'Add some, or raise the budget, in the AI Gateway settings at vercel.com.',
    again: false,
  },
  busy: {
    what: 'My model is too busy or out of reach right now.',
    everyone: 'Give it a minute, then try again.',
    owner: 'Give it a minute, then try again. If that keeps happening, name more models in MODEL_FALLBACKS.',
    again: true,
  },
  timeout: {
    what: 'My model took too long, so I stopped waiting.',
    everyone: 'Try again, or ask for less at once.',
    owner: 'Try again, or ask for less at once. If that keeps happening, name a faster model in MODEL_ID.',
    again: true,
  },
  policy: {
    what: "I can't answer: no provider of my model keeps to the privacy rules of this bot.",
    everyone: 'Only its owner can change that.',
    owner: 'Name another model in MODEL_ID, or a looser rule in DATA_POLICY.',
    again: false,
  },
  filtered: {
    what: 'The provider of my model held the answer back because of what is in it.',
    everyone: 'Try putting it another way.',
    owner: 'Try putting it another way, or another model in MODEL_ID.',
    again: false,
  },
  refused: {
    what: 'My model did not take that question, and asking the same again will not change that.',
    everyone: 'The owner of this bot can find out why.',
    owner: 'The log says why. AI_GATEWAY_API_KEY and MODEL_ID are the first things to check.',
    again: false,
  },
  unreadable: {
    what: 'My model sent back something I could not read.',
    everyone: 'Try again.',
    owner: 'Try again. The log says what was wrong with it.',
    again: true,
  },
};

/** For everything else that can go wrong. */
const UNKNOWN: Explanation = {
  what: 'Something went wrong on my side, so I have no answer.',
  everyone: 'Try again in a moment.',
  owner: 'Try again in a moment. The log says what it was.',
  again: true,
};

/** What the owner can do when a voice message was not turned into text: that takes another model than answering. */
const HEARING_ADVICE: Readonly<Record<GatewayErrorKind, string>> = {
  'no-credit':
    'The credit is used up: add some, or raise the budget, in the AI Gateway settings at vercel.com. TRANSCRIBE_MODEL_ID says which model it takes.',
  busy: 'The model in TRANSCRIBE_MODEL_ID is too busy or out of reach. Give it a minute, then try again, or name another one.',
  timeout: 'It took too long. Try again with a shorter one, or name a faster model in TRANSCRIBE_MODEL_ID.',
  policy:
    'No provider of the model in TRANSCRIBE_MODEL_ID keeps to the rule in DATA_POLICY. Name another model, or a looser rule.',
  filtered: 'The provider held back what is in it. Write it to me, or name another model in TRANSCRIBE_MODEL_ID.',
  refused: 'The log says why. TRANSCRIBE_MODEL_ID and AI_GATEWAY_API_KEY are the first things to check.',
  unreadable:
    'I could not read what came back. Try again, or name another model in TRANSCRIBE_MODEL_ID. The log says what was wrong with it.',
};

/** Turning a voice message into text failed. Why is its `cause`. */
export class HearingError extends Error {
  /** Tells it apart in the log. */
  override name = 'HearingError';

  /**
   * @param cause What went wrong.
   */
  constructor(cause: unknown) {
    super('Could not turn a voice message into text.', { cause });
  }
}

/** What it means that a voice message was not turned into text. */
function hearingExplanation({ cause }: HearingError): Explanation {
  const { again } = explanationOf(cause);
  return {
    what: 'I could not listen to your voice message.',
    everyone: again ? 'Try again in a moment, or write it to me instead.' : 'Write it to me instead.',
    owner:
      cause instanceof GatewayError
        ? HEARING_ADVICE[cause.kind]
        : 'Try again in a moment. The log says what it was; TRANSCRIBE_MODEL_ID is the first thing to check.',
    again,
  };
}

function explanationOf(error: unknown): Explanation {
  if (error instanceof HearingError) return hearingExplanation(error);
  return error instanceof GatewayError ? EXPLANATIONS[error.kind] : UNKNOWN;
}

/**
 * Says in one sentence what went wrong, for a text that goes on in its own way.
 *
 * @param error What went wrong.
 * @returns The sentence.
 */
export function whatHappened(error: unknown): string {
  return explanationOf(error).what;
}

/**
 * What to tell someone when answering them failed. What the error itself says stays in the log.
 *
 * @param error What went wrong.
 * @param isOwner Whether it is the owner of the bot, who is told what to look at.
 * @returns The reply.
 */
export function failureMessage(error: unknown, isOwner: boolean = false): string {
  const { what, everyone, owner } = explanationOf(error);
  return `${what} ${isOwner ? owner : everyone}`;
}

/**
 * Says whether asking the same again can help after a failure.
 *
 * @param error What went wrong.
 * @returns Whether it can.
 */
export function isWorthAnotherTry(error: unknown): boolean {
  return explanationOf(error).again;
}
