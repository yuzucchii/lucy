import { z } from 'zod';
import { AUDIT_ACTIONS } from './domain';

const time = z.number().int();

/** Validates {@link AuditAction}. */
export const auditActionSchema = z.enum(AUDIT_ACTIONS);

/** Validates {@link AddAuditEventInput}. */
export const addAuditEventInputSchema = z.strictObject({
  at: time,
  actorId: z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake'),
  action: auditActionSchema,
  subject: z.string(),
  detail: z.string(),
});

/** Validates {@link FindLatestAuditEventsInput}. */
export const findLatestAuditEventsInputSchema = z.strictObject({ limit: z.number().int().positive() });

/** Validates {@link RemoveAuditEventsBeforeInput}. */
export const removeAuditEventsBeforeInputSchema = z.strictObject({ at: time });
