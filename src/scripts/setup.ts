// Sets the bot up by asking a few questions. Usage: npm run setup, or npm run setup -- --check
import { runSetup } from '../setup/run';

if (require.main === module) {
  runSetup({
    args: process.argv.slice(2),
    folder: process.cwd(),
    env: process.env,
    input: process.stdin,
    output: process.stdout,
    request: fetch,
  }).then(
    (exitCode: number): void => {
      process.exitCode = exitCode;
    },
    (error: unknown): void => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
