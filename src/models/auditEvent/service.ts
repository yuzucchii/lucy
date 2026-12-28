import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { AuditEvent } from './domain';
import type { AddAuditEventInput, FindLatestAuditEventsInput, RemoveAuditEventsBeforeInput } from './dto';
import { AuditEventValidationError } from './errors';
import { countAuditEvents, deleteAuditEventsBefore, findLatestAuditEvents, insertAuditEvent } from './repository';
import {
  addAuditEventInputSchema,
  findLatestAuditEventsInputSchema,
  removeAuditEventsBeforeInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link AuditEventValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AuditEventValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records that something happened.
 *
 * @param db The connection.
 * @param input What happened, when, and who did it.
 * @returns The recorded event.
 */
export async function addAuditEvent(db: Prisma.TransactionClient, input: AddAuditEventInput): Promise<AuditEvent> {
  return insertAuditEvent(db, validate(addAuditEventInputSchema, input));
}

/**
 * Lists the events that happened last.
 *
 * @param db The connection.
 * @param input The most events to return.
 * @returns The events, newest first.
 */
export async function getLatestAuditEvents(
  db: Prisma.TransactionClient,
  input: FindLatestAuditEventsInput,
): Promise<AuditEvent[]> {
  const { limit } = validate(findLatestAuditEventsInputSchema, input);
  return findLatestAuditEvents(db, limit);
}

/**
 * Forgets the events from before a time.
 *
 * @param db The connection.
 * @param input The time. An event of exactly this time stays.
 * @returns How many were removed.
 */
export async function removeAuditEventsBefore(
  db: Prisma.TransactionClient,
  input: RemoveAuditEventsBeforeInput,
): Promise<number> {
  const { at } = validate(removeAuditEventsBeforeInputSchema, input);
  return deleteAuditEventsBefore(db, at);
}

/**
 * Says how many events are recorded.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getAuditEventCount(db: Prisma.TransactionClient): Promise<number> {
  return countAuditEvents(db);
}
