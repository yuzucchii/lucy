const HIDDEN = '[secret]';

/** Credentials that are known by their shape, and places that hold one. The first group, when there is one, stays. */
const SHAPES: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:xai-|vck_|gh[pousr]_|github_pat_|xox[abprs]-)[A-Za-z0-9_-]{16,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g,
  /(\bBearer )[A-Za-z0-9._~+/=-]{8,}/gi,
  /(\b[A-Z0-9_]*(?:API_KEY|APIKEY|TOKEN|SECRET|PASSWORD)(?![A-Z])[A-Z0-9_]*=)["']?[^\s"']+/g,
  /(--api-key[= ])[^\s"']+/g,
  /([?&](?:api_?key|key|token|access_token|secret)=)[^&\s"']+/gi,
  /(:\/\/)[^/\s:@"']+:[^/\s@"']+(?=@)/g,
];

/**
 * Blanks out credentials in text that is about to be shown or given to the model.
 *
 * @param text The text.
 * @param secrets Values that are known to be secret.
 * @returns The text without them, and without anything that looks like a credential.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const known = secrets.reduce(
    (clean: string, secret: string): string => (secret ? clean.replaceAll(secret, HIDDEN) : clean),
    text,
  );
  return SHAPES.reduce(
    (clean: string, shape: RegExp): string =>
      clean.replace(shape, (_: string, kept: unknown): string => `${typeof kept === 'string' ? kept : ''}${HIDDEN}`),
    known,
  );
}
