import { z } from 'zod';
import { GATEWAY_BASE_URL } from '../config';
import type { DataPolicy } from '../llm/request';
import { askWeb, canBeKey, type WebRequest, uncheckedReason } from '../webAnswer';

/** An amount of dollars, which the gateway writes as text. */
const dollars = z.union([z.string().trim().min(1), z.number()]).transform(Number).pipe(z.number());

const creditsSchema = z.object({
  balance: dollars,
  total_used: dollars.optional().catch(undefined),
  token_pass: z.object({ remaining: dollars }).nullish().catch(undefined),
});

/**
 * How much an account can spend.
 *
 * - `credit`: there is something left.
 * - `new`: nothing, and nothing was ever spent. The free credit of a new account starts with its first request.
 * - `empty`: nothing is left.
 */
export type Balance = 'credit' | 'new' | 'empty';

/** What came of asking the gateway about a key. */
export type KeyCheck =
  | { kind: 'found'; balance: Balance }
  | { kind: 'rejected' }
  | { kind: 'unchecked'; reason: string };

/** What to tell the owner about each balance. */
export const BALANCE_TEXT: Readonly<Record<Balance, string>> = {
  credit: 'The gateway accepts the key, and there is credit left.',
  new: 'The gateway accepts the key. The balance is 0: the free credit of a new account starts with the first request.',
  empty:
    'The gateway accepts the key, but the balance is 0, so no model may answer. Add credit under "AI Gateway" at https://vercel.com/dashboard.',
};

/**
 * Asks the gateway whether it accepts a key and whether there is credit.
 *
 * @param key The key.
 * @param request How the gateway is asked.
 * @param stopped Ends the request early.
 * @returns The balance, or that the gateway rejects the key, or why that could not be found out.
 */
export async function checkGatewayKey(key: string, request: WebRequest, stopped?: AbortSignal): Promise<KeyCheck> {
  if (!canBeKey(key)) return { kind: 'rejected' };
  const answer = await askWeb(request, `${GATEWAY_BASE_URL}/credits`, { authorization: `Bearer ${key}` }, stopped);
  if (answer.status === 401) return { kind: 'rejected' };
  const read = answer.status === 200 ? creditsSchema.safeParse(answer.body) : undefined;
  if (!read?.success) return { kind: 'unchecked', reason: uncheckedReason('the gateway', answer) };
  const { balance, total_used: used, token_pass: pass } = read.data;
  if (balance > 0 || (pass && pass.remaining > 0)) return { kind: 'found', balance: 'credit' };
  return { kind: 'found', balance: used === 0 ? 'new' : 'empty' };
}

const endpointSchema = z.object({ has_no_training: z.boolean().optional(), has_zdr: z.boolean().optional() });
type Endpoint = z.infer<typeof endpointSchema>;
const endpointsSchema = z.object({ data: z.object({ endpoints: z.array(endpointSchema) }) });

/** Whether a provider keeps to each policy; undefined when the gateway does not say. */
const KEEPS_TO: Readonly<Record<DataPolicy, (endpoint: Endpoint) => boolean | undefined>> = {
  any: (): boolean => true,
  'no-training': ({ has_no_training: untrained }: Endpoint): boolean | undefined => untrained,
  // Requests under this policy ask for both, so a provider has to promise both.
  'no-retention': ({ has_no_training: untrained, has_zdr: unkept }: Endpoint): boolean | undefined =>
    untrained === false || unkept === false ? false : untrained && unkept,
};

/** Whether a model can be used: `missing` does not exist, `policy` has no provider that keeps to the data policy. */
export type ModelCheck = { kind: 'usable' | 'missing' | 'policy' } | { kind: 'unchecked'; reason: string };

/**
 * Looks a model up in the gateway's public list, for which no key is sent.
 *
 * @param modelId The model, as `creator/model`.
 * @param policy What its providers may do with what they are sent.
 * @param request How the gateway is asked.
 * @returns Whether it can be used, or why that could not be found out.
 */
export async function checkModel(modelId: string, policy: DataPolicy, request: WebRequest): Promise<ModelCheck> {
  const path = modelId.split('/').map(encodeURIComponent).join('/');
  const answer = await askWeb(request, `${GATEWAY_BASE_URL}/models/${path}/endpoints`, {});
  if (answer.status === 404) return { kind: 'missing' };
  const read = answer.status === 200 ? endpointsSchema.safeParse(answer.body) : undefined;
  if (!read?.success) return { kind: 'unchecked', reason: uncheckedReason('the gateway', answer) };
  const kept = read.data.data.endpoints.map(KEEPS_TO[policy]);
  if (kept.includes(true)) return { kind: 'usable' };
  if (kept.includes(undefined)) {
    return { kind: 'unchecked', reason: 'The gateway does not say what its providers do with data.' };
  }
  return { kind: 'policy' };
}
