import { z } from 'zod';
import { GRANTABLE_LEVELS } from './domain';

const userId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const time = z.number().int();

/** Validates {@link GrantableLevel}. */
export const grantableLevelSchema = z.enum(GRANTABLE_LEVELS);

/** Validates {@link SaveAllowedUserInput}. */
export const saveAllowedUserInputSchema = z.strictObject({ userId, level: grantableLevelSchema, addedAt: time });

/** Validates {@link RemoveAllowedUserInput}. */
export const removeAllowedUserInputSchema = z.strictObject({ userId });
