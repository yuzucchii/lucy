import type { Env } from '../env';
import type { DataPolicy } from '../llm/gateway';

/** What the host set about the models, which the services themselves have no use for. */
export interface ModelFacts {
  /** The model that answers. */
  readonly model: string;
  /** The models that answer when it fails, in their order. */
  readonly fallbacks: readonly string[];
  /** What the providers may do with what they are sent. */
  readonly dataPolicy: DataPolicy;
  /** The model that turns voice messages into text; absent when they are not listened to. */
  readonly transcribeModel?: string;
}

/**
 * Takes what the status says about the models out of the settings. No key is in it.
 *
 * @param env The host's settings.
 * @returns It.
 */
export function modelFacts({
  model,
  dataPolicy,
  transcribeModelId,
}: Pick<Env, 'model' | 'dataPolicy' | 'transcribeModelId'>): ModelFacts {
  return { model: model.id, fallbacks: model.fallbacks, dataPolicy, transcribeModel: transcribeModelId };
}
