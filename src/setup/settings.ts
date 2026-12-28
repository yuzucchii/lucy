import { type Env, readEnv } from '../env';

/**
 * One setting as the bot takes it.
 *
 * @param env The settings.
 * @param name Its name.
 * @returns Its value without surrounding white space, or undefined when it is blank or missing.
 */
export function setting(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

/**
 * The gateway key, under either of its names.
 *
 * @param env The settings.
 * @returns The key, or undefined when there is none.
 */
export function gatewayKeyOf(env: NodeJS.ProcessEnv): string | undefined {
  return setting(env, 'AI_GATEWAY_API_KEY') ?? setting(env, 'VERCEL_AI_GATEWAY_API_KEY');
}

/** What the bot makes of the settings. */
export interface SettingsReading {
  /** The settings, when it accepts them. */
  env?: Env;
  /** Its sentences about what is wrong otherwise. They never hold a value. */
  problems: readonly string[];
}

/**
 * Reads the settings as the bot does when it starts.
 *
 * @param env The settings.
 * @returns What the bot makes of them.
 */
export function readSettings(env: NodeJS.ProcessEnv): SettingsReading {
  try {
    return { env: readEnv(env), problems: [] };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { problems: error.message.split('\n') };
  }
}

/**
 * Finds out which time zone the bot takes for a setting.
 *
 * @param name The setting; without it, it is the one of this machine.
 * @returns The time zone, or undefined when the bot does not accept the setting.
 */
export function acceptedTimeZone(name?: string): string | undefined {
  // The bot itself is asked, so that the wizard takes exactly what the bot takes. It wants two keys, whatever they are.
  return readSettings({ DISCORD_API_KEY: 'none', AI_GATEWAY_API_KEY: 'none', TIME_ZONE: name }).env?.timeZone;
}
