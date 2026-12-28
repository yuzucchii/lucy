/** How a web service is asked: `fetch`, or a stand-in for it. */
export type WebRequest = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<Pick<Response, 'status' | 'json'>>;

/** What came back: an answer with its status, or why there was none. */
export type WebAnswer = { status: number; body: unknown } | { status?: undefined; why: string };

/** After this long an answer is no longer waited for. */
const TIMEOUT_MS = 15_000;

/** The system's short name for a failure, such as ENOTFOUND. Messages are left out: they may repeat a header. */
function failureName(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if (error.name === 'TimeoutError') return `no answer within ${TIMEOUT_MS / 1000} seconds`;
  if ('code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(error.code)) return error.code;
  return failureName(error.cause);
}

/**
 * Asks a web service one question.
 *
 * @param request How it is asked.
 * @param url The address.
 * @param headers What is sent along. Nothing of it is ever part of the answer.
 * @param stopped Ends the request early. Without it only the time limit does.
 * @returns The answer; its `body` is undefined when it is not JSON. Rejects only when `stopped` ended it.
 */
export async function askWeb(
  request: WebRequest,
  url: string,
  headers: Record<string, string>,
  stopped?: AbortSignal,
): Promise<WebAnswer> {
  const limit = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await request(url, { headers, signal: stopped ? AbortSignal.any([stopped, limit]) : limit });
    return { status: response.status, body: await readJson(response) };
  } catch (error) {
    stopped?.throwIfAborted();
    return { why: failureName(error) ?? 'no connection' };
  }
}

/** The JSON of an answer. A page of a proxy or a login is none, which leaves the status to go by. */
async function readJson(response: Pick<Response, 'json'>): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/**
 * Says why something could not be checked.
 *
 * @param service Who was asked, as in the middle of a sentence.
 * @param answer What came back.
 * @returns A sentence.
 */
export function uncheckedReason(service: string, answer: WebAnswer): string {
  if (answer.status === undefined) return `I could not reach ${service} (${answer.why}).`;
  if (answer.status === 200) return `I cannot read the answer of ${service}.`;
  return `I got no usable answer from ${service} (HTTP ${answer.status}).`;
}

/**
 * Makes a name from outside fit to be written to a terminal.
 *
 * @param text The name.
 * @returns The name without characters that move the cursor, change colors or turn the direction of writing.
 */
export function plain(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, '');
}

/**
 * Tells whether a text can be a key or token at all: visible ASCII characters without a space. Others cannot be sent.
 *
 * @param text The text.
 * @returns Whether it can.
 */
export function canBeKey(text: string): boolean {
  return /^[\x21-\x7e]+$/.test(text);
}
