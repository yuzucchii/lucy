import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

/** The program's own package.json. It is two folders up from src/status, from dist/status and in the Docker image. */
const PACKAGE_FILE = join(__dirname, '..', '..', 'package.json');

const packageSchema = z.object({ version: z.string().min(1).max(50) });

/**
 * Reads which version of the bot this is.
 *
 * @returns The version, such as `2.0.0`.
 */
export async function readVersion(): Promise<string> {
  return packageSchema.parse(JSON.parse(await readFile(PACKAGE_FILE, 'utf8'))).version;
}
