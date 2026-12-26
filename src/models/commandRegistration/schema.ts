import { z } from 'zod';

const guildId = z.string().regex(/^\d{1,20}$/);

/** Validates {@link SaveCommandRegistrationInput}. */
export const saveCommandRegistrationInputSchema = z.strictObject({
  guildId,
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  joinedAt: z.number().int(),
});

/** Validates {@link FindCommandRegistrationInput}. */
export const findCommandRegistrationInputSchema = z.strictObject({ guildId });
