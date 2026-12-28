import { GatewayError, type GatewayProblem, kindOfProblem, readProblem } from './errors';

/**
 * The answers that say "not now": too many requests, or a gateway that is briefly down. Only after these is a request
 * made again. After any other fault the model may have done its work, which would then be paid for twice.
 */
export const BUSY_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

/** How much is quoted of an answer that is not in the gateway's format. */
const QUOTED_CHARS = 300;

/**
 * Reads how long a refusing answer asks to wait.
 *
 * @param header Its `Retry-After` header, which gives seconds or a date.
 * @returns The wait in milliseconds, or nothing when it names none.
 */
export function retryAfterMs(header: string | null): number | undefined {
  if (header === null || !header.trim()) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(seconds, 0) * 1_000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(date - Date.now(), 0);
}

/**
 * Reads a refusing answer.
 *
 * @param what What has happened, for the start of the message.
 * @param status The HTTP status of the answer.
 * @param text Its body.
 * @returns The error it stands for, in the gateway's own words.
 */
export function refusedAnswer(what: string, status: number, text: string): GatewayError {
  let problem: GatewayProblem | undefined;
  try {
    problem = readProblem(JSON.parse(text));
  } catch (error) {
    // Whatever stands before the gateway refuses in other formats: what it wrote is quoted as it is.
    if (!(error instanceof SyntaxError)) throw error;
  }
  const words = problem?.message ?? text.slice(0, QUOTED_CHARS);
  return new GatewayError(words ? `${what}: ${words}` : what, status, { kind: kindOfProblem(problem, status) });
}
