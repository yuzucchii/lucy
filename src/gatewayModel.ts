import type { GatewayModel } from './chat';
import { GATEWAY_BASE_URL, LIMITS } from './config';
import type { Env } from './env';
import { createGatewayClient } from './llm/gateway';

/**
 * The model at the gateway, asked the way the host set it.
 *
 * @param env The host's settings.
 * @param onNote Told, in one line for the log, when the client changes how it asks.
 * @param request Stands in for the network in tests.
 * @returns The model.
 */
export function gatewayModel(env: Env, onNote: (line: string) => void, request?: typeof fetch): GatewayModel {
  const { replies, model, dataPolicy } = env;
  return {
    complete: createGatewayClient({
      apiKey: replies.apiKey,
      model: model.id,
      fallbacks: model.fallbacks,
      dataPolicy,
      reasoningEffort: model.reasoningEffort,
      baseUrl: GATEWAY_BASE_URL,
      maxTokens: LIMITS.answerTokens,
      onNote,
      fetch: request,
    }),
    toolReasoningEffort: model.toolReasoningEffort,
    deepModel: model.deepId,
  };
}
