import { parseEnv } from 'node:util';
import { inviteUrl } from '../discord/invite';
import { type DiscordApplication, openPointLines } from './discordApplication';
import { isOpenToOthers, readEnvFile, withSettings, writeEnvFile } from './envFile';
import { askGatewayKey, askMalachite, askOwner, askTimeZone, askToken, type Interview } from './questions';
import { readSettings } from './settings';
import type { Terminal } from './terminal';
import type { WebRequest } from '../webAnswer';

/** The settings the wizard asks about. */
const ASKED = [
  'DISCORD_API_KEY',
  'DISCORD_OWNER_ID',
  'AI_GATEWAY_API_KEY',
  'TIME_ZONE',
  'MALACHITE_AGENT_ID',
  'REPLY_MODE',
] as const;

/** What the wizard works with. */
export interface WizardOptions {
  /** The project folder, where `.env` is. */
  folder: string;
  /** The environment the setup runs in. */
  env: NodeJS.ProcessEnv;
  /** How Discord and the gateway are asked. */
  request: WebRequest;
  /** Where the questions are asked. It is open already. */
  terminal: Terminal;
}

/** Says what is left to do once `.env` is written. */
function sayNextSteps(terminal: Terminal, application: DiscordApplication | undefined): void {
  if (application?.openPoints.length) {
    terminal.say('', 'The bot does not start before this is changed:', ...openPointLines(application));
  }
  if (application) {
    terminal.say(
      '',
      'Add the bot to your server with this link, signed in to Discord as the owner of the application:',
      inviteUrl(application.id),
    );
  } else {
    terminal.say('', '`npm start` prints the link that adds the bot to your server.');
  }
  terminal.say(
    '',
    'Next:',
    '1. Run `npm start` here.',
    '2. In your server, run /init. It makes a channel to talk to the bot.',
  );
}

/**
 * Leads through the setup and writes `.env` at its end. Until then nothing is changed.
 *
 * @param options What it works with.
 * @returns Once `.env` is written. Rejects with a refusal when the person stops or the file cannot be used.
 */
export async function runWizard({ folder, env, request, terminal }: WizardOptions): Promise<void> {
  const file = readEnvFile(folder);
  const current = parseEnv(file.text);
  const answers = new Map<string, string>();
  const interview: Interview = { terminal, current, env, request, answers };
  terminal.say(
    'I ask a few questions, check your answers and write them to .env, the settings file of the bot.',
    'Your keys never show here, and they are sent nowhere but to Discord and the AI Gateway.',
    'Nothing is changed before the end. Ctrl+C stops, and everything stays as it was.',
  );
  const overruled = ASKED.filter((name: string): boolean => env[name] !== undefined && env[name] !== current[name]);
  if (overruled.length) {
    terminal.say(`Note: ${overruled.join(' and ')} is also set in your environment, which counts more than .env.`);
  }

  const application = await askToken(interview);
  await askOwner(interview, application);
  await askGatewayKey(interview);
  await askTimeZone(interview);
  await askMalachite(interview);

  const text = withSettings(file.text, answers);
  if (file.exists && text === file.text && !isOpenToOthers(file.path)) {
    terminal.say('', 'Your .env has all of this already, so I left it as it is.');
  } else {
    writeEnvFile(file, text);
    terminal.say('', 'Your .env is written. Only your user on this machine can read it.');
  }
  // The way Node puts them together when the bot starts.
  const { problems } = readSettings({ ...parseEnv(text), ...env });
  if (problems.length) {
    terminal.say(
      'Something else in the settings keeps the bot from starting:',
      ...problems.map((line: string): string => `- ${line}`),
    );
  }
  sayNextSteps(terminal, application);
}
