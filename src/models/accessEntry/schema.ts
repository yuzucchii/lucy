import { z } from 'zod';
import { ENTRY_LEVELS, GRANTABLE_LEVELS, type Permission, PERMISSIONS, SUBJECT_KINDS } from './domain';

const snowflake = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const time = z.number().int();

/** Validates {@link SubjectKind}. */
export const subjectKindSchema = z.enum(SUBJECT_KINDS);

/** Validates {@link EntryLevel}. */
export const entryLevelSchema = z.enum(ENTRY_LEVELS);

/** Validates {@link GrantableLevel}. */
export const grantableLevelSchema = z.enum(GRANTABLE_LEVELS);

/** Validates {@link Permission}. */
export const permissionSchema = z.enum(PERMISSIONS);

/** Reads a column that holds a JSON list of permissions, without those this version does not know. */
const permissionsColumn = z
  .string()
  .transform((column: string, context: z.RefinementCtx): unknown => {
    try {
      return JSON.parse(column);
    } catch (error) {
      context.addIssue({ code: 'custom', message: `Expected JSON: ${String(error)}` });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.unknown()))
  .transform((names: unknown[]): Permission[] =>
    names.flatMap((name: unknown): Permission[] => {
      const known = permissionSchema.safeParse(name);
      return known.success ? [known.data] : [];
    }),
  );

/** The columns of `access_entries` that hold more than Prisma's types say. */
export const accessEntryColumnsSchema = z.strictObject({
  subject_kind: subjectKindSchema,
  level: entryLevelSchema,
  granted: permissionsColumn,
  withheld: permissionsColumn,
});

/** Validates {@link SaveAccessEntryInput}. */
export const saveAccessEntryInputSchema = z
  .strictObject({
    subjectKind: subjectKindSchema,
    subjectId: snowflake,
    guildId: snowflake.nullable(),
    level: entryLevelSchema,
    granted: z.array(permissionSchema),
    withheld: z.array(permissionSchema),
    dailyQuestions: z.int32().nonnegative().nullable(),
    expiresAt: time.nullable(),
    addedBy: snowflake.nullable(),
    addedAt: time,
  })
  .refine(
    ({ subjectKind, guildId }: { subjectKind: string; guildId: string | null }): boolean =>
      (subjectKind === 'role') === (guildId !== null),
    { path: ['guildId'], message: 'A role belongs to a server, and a person to none' },
  );

/** Validates {@link RemoveAccessEntryInput}. */
export const removeAccessEntryInputSchema = z.strictObject({ subjectKind: subjectKindSchema, subjectId: snowflake });
