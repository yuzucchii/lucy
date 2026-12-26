import { defineConfig } from 'prisma/config';
import { z } from 'zod';

/** The file `prisma db pull` reads when `DATABASE_URL` is not set. */
const DEFAULT_URL = 'file:./data/app.db';

// An empty variable means the same as none.
const url = z
  .string()
  .trim()
  .default('')
  .transform((value: string): string => value || DEFAULT_URL)
  .parse(process.env.DATABASE_URL);

/**
 * The Prisma CLI's settings, used to generate the client and for `prisma db pull`. The bot creates and opens its
 * database itself: never point `db push` or `migrate` at it.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url },
});
