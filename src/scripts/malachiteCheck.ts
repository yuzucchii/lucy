// Tests the bot's connection to Malachite without Discord. Reads only; starts no agent.
import { type MalachiteSettings, malachiteSettings } from '../env';
import { MlcCli } from '../malachite/cli';
import { type DiscoveredTool, Malachite } from '../malachite/client';
import { isReadOnly } from '../malachite/toolPolicy';

/**
 * Runs `mlc` as the bot would, then connects to Malachite over MCP and prints what the bot can do.
 *
 * @param env The environment with the Malachite settings.
 * @returns Whether everything that is set up works.
 */
export async function checkMalachite(env: NodeJS.ProcessEnv): Promise<boolean> {
  let settings: MalachiteSettings | undefined;
  try {
    settings = malachiteSettings(env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return false;
  }
  // With a remote MCP server the bot has a command line only when MALACHITE_MLC_PATH names the program.
  const mlcPath = env.MALACHITE_MLC_PATH?.trim() || (settings?.url === undefined ? 'mlc' : undefined);
  if (mlcPath !== undefined) {
    try {
      const version = await new MlcCli({ command: mlcPath, env }).run(['version']);
      console.log(version.text);
      if (version.isError) return false;
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return false;
    }
  }
  if (!settings) {
    console.error('Neither MALACHITE_AGENT_ID nor MALACHITE_MCP_URL is set.');
    return false;
  }
  try {
    // What `mlc` reports is shown here, in your own terminal, to say why a connection failed.
    const malachite = new Malachite(settings.url === undefined ? { ...settings, stderr: 'inherit' } : settings);
    const children = await malachite.check();
    console.log(`Connected. The agent is offered the spawn tools and has ${children.length} child agent(s).`);
    const names = (await malachite.tools()).map((tool: DiscoveredTool): string => tool.name).sort();
    const reading = names.filter(isReadOnly);
    const changing = names.filter((name: string): boolean => !isReadOnly(name));
    console.log(`Run without asking (${reading.length}): ${reading.join(', ')}`);
    console.log(`Need your confirmation (${changing.length}): ${changing.join(', ')}`);
    return true;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return false;
  }
}

if (require.main === module) {
  checkMalachite(process.env).then(
    (connected: boolean): void => {
      process.exitCode = connected ? 0 : 1;
    },
    (error: unknown): void => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
