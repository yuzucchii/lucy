import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join, sep } from 'node:path';

/** Whether there is a program at a path that this user may run. */
function isProgram(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch (error) {
    // Whatever the system refuses here, it refuses to the bot as well: a file that is missing or not its to run.
    if (error instanceof Error && 'code' in error) return false;
    throw error;
  }
}

/**
 * Looks for a program the way the system does when the bot starts it. Nothing is run.
 *
 * @param command Its name, or a path to it.
 * @param env The environment, for its `PATH`.
 * @returns Whether it is there.
 */
export function hasProgram(command: string, env: NodeJS.ProcessEnv): boolean {
  if (command.includes(sep)) return isProgram(command);
  const folders = env.PATH?.split(delimiter).filter(Boolean) ?? [];
  return folders.some((folder: string): boolean => isProgram(join(folder, command)));
}
