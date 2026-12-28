import { z } from 'zod';

const userId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');

/** Whether this machine can reckon in a time zone. Intl throws for a name it does not know. */
function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Validates {@link SavePersonSettingInput}. */
export const savePersonSettingInputSchema = z.strictObject({
  userId,
  timeZone: z.string().refine(isTimeZone, 'Expected a time zone such as Europe/Berlin'),
});

/** Validates {@link FindPersonSettingInput}. */
export const findPersonSettingInputSchema = z.strictObject({ userId });
