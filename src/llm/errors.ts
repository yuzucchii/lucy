import { z } from 'zod';

/**
 * Why a request failed, as far as it matters for what to do next.
 *
 * - `no-credit`: the gateway wants to be paid first, or a budget is used up.
 * - `busy`: too many requests, or the gateway or the provider is down for the moment.
 * - `timeout`: the answer took too long.
 * - `policy`: no provider of the model keeps to the data policy, or the account may not ask for it.
 * - `filtered`: the provider held the answer back for what is in it.
 * - `refused`: the gateway does not take the request; the same one is refused again.
 * - `unreadable`: an answer came, but none that can be used.
 */
export const GATEWAY_ERROR_KINDS = [
  'no-credit',
  'busy',
  'timeout',
  'policy',
  'filtered',
  'refused',
  'unreadable',
] as const;

/** Why a request failed: see {@link GATEWAY_ERROR_KINDS}. */
export type GatewayErrorKind = (typeof GATEWAY_ERROR_KINDS)[number];

/** Accepts one of the kinds of failure. */
export const gatewayErrorKindSchema = z.enum(GATEWAY_ERROR_KINDS);

/** What is known about a failure besides its message. */
export interface GatewayErrorOptions extends ErrorOptions {
  /** Why it failed. Absent: what the HTTP status says. */
  kind?: GatewayErrorKind;
}

/** What an HTTP status says about a failure; without one there was no answer that could be read. */
function kindOfStatus(status: number | undefined): GatewayErrorKind {
  if (status === 402) return 'no-credit';
  if (status === 429 || (status !== undefined && status >= 500)) return 'busy';
  return status !== undefined && status >= 400 ? 'refused' : 'unreadable';
}

/** A request to the AI Gateway that failed. */
export class GatewayError extends Error {
  /** Why it failed. */
  readonly kind: GatewayErrorKind;

  /**
   * @param message What went wrong.
   * @param status The HTTP status, when the gateway answered with an error.
   * @param options Why it failed, and the error behind this one as its `cause`.
   */
  constructor(
    message: string,
    /** The HTTP status of a refusing answer; absent when there was no answer. */
    readonly status?: number,
    options: GatewayErrorOptions = {},
  ) {
    super(message, options);
    this.name = 'GatewayError';
    this.kind = options.kind ?? kindOfStatus(status);
  }
}

/** The answer was no longer wanted: whoever asked for it stopped the request. */
export class StoppedError extends Error {
  /**
   * @param text What had been written by then, as `onText` was last told it.
   * @param options The error the stopped request ended with, as its `cause`.
   */
  constructor(
    /** What had been written by then, as `onText` was last told it; empty when there was nothing yet. */
    readonly text: string,
    options?: ErrorOptions,
  ) {
    super('The request was stopped.', options);
    this.name = 'StoppedError';
  }
}

/** What the gateway says is wrong, in an answer or in the middle of a stream. */
export interface GatewayProblem {
  /** Its words. */
  message: string;
  /** Its name for the kind of problem. */
  type?: string;
  /** The HTTP status it goes with, when a stream that had begun well says so. */
  status?: number;
}

// An error counts whatever else is said about it: a detail of another type is taken as not given.
const detail = z.string().optional().catch(undefined);
const problemSchema = z.object({
  // Limits and credit come as `{ error: { message, type } }`, data policies as `{ error: message, type }`.
  error: z.union([z.string(), z.looseObject({ message: detail, type: detail })]),
  type: detail,
  statusCode: z.number().optional().catch(undefined),
});

/**
 * Reads what the gateway says is wrong.
 *
 * @param json An answer or a piece of a stream.
 * @returns The problem, or nothing when none is named there.
 */
export function readProblem(json: unknown): GatewayProblem | undefined {
  const { data } = problemSchema.safeParse(json);
  if (!data) return undefined;
  const { error, type, statusCode: status } = data;
  if (typeof error === 'string') return { message: error, type, status };
  return { message: error.message ?? JSON.stringify(error), type: error.type ?? type, status };
}

/** The gateway's names for problems that say more than the status they come with. */
const KINDS_OF_TYPES: ReadonlyMap<string, GatewayErrorKind> = new Map([
  ['no_zdr_providers_available', 'policy'],
  ['quota_for_entity_exceeded', 'no-credit'],
  ['rate_limit_exceeded', 'busy'],
  ['invalid_request_error', 'refused'],
  ['permission_denied', 'refused'],
]);

/** The statuses of refusals over a data policy, and their words: nothing else tells them from others of their type. */
const POLICY_STATUSES: ReadonlySet<number> = new Set([400, 403]);
const POLICY_WORDS = /disallows? prompt training|zero data retention|\bZDR\b/i;

/**
 * Finds out why a request failed.
 *
 * @param problem What the gateway says is wrong, as far as it says anything.
 * @param status The HTTP status of the answer, unless that was a good one.
 * @returns The kind of failure. A stream that breaks off for a reason it does not name is `busy`.
 */
export function kindOfProblem(problem: GatewayProblem | undefined, status?: number): GatewayErrorKind {
  const code = status ?? problem?.status;
  const named = KINDS_OF_TYPES.get(problem?.type ?? '');
  if (named === 'policy') return named;
  if (code === undefined) return named ?? 'busy';
  return problem && POLICY_STATUSES.has(code) && POLICY_WORDS.test(problem.message) ? 'policy' : kindOfStatus(code);
}
