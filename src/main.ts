import { dirname, join } from 'node:path';
import { SeyfertError } from 'seyfert';
import { createClient } from './client';
import {
  AGENT_REPLY_MINUTES,
  GATEWAY_BASE_URL,
  LIMITS,
  PROFILE_FOLDER,
  PUSH_TIMEOUT_MS,
  SKILLS_FOLDER,
  SOUL_EXAMPLE_FILE,
} from './config';
import { startIfApplicationFits } from './discord/applicationCheck';
import { type Env, readEnv } from './env';
import { createGatewayClient } from './llm/gateway';
import { MlcCli } from './malachite/cli';
import { Malachite } from './malachite/client';
import { Program } from './malachite/program';
import { GitPush } from './malachite/push';
import { Shell } from './malachite/shell';
import { createServices, type ServiceOptions, type Services } from './services';

function loadEnv(): Env {
  try {
    return readEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

/** The Malachite agent that answers the owner, when the host set one. */
function replyAgent({ replies }: Env, secrets: readonly string[]): ServiceOptions['replyAgent'] {
  if (replies.mode !== 'agent') return undefined;
  const { agentId, command } = replies;
  console.info('The Malachite agent of MALACHITE_AGENT_ID answers the owner; the model answers everyone else.');
  return { agentId, command, env: process.env, secrets, replyMinutes: AGENT_REPLY_MINUTES };
}

/** The model at the gateway, as the host set it. */
function gatewayModel({ replies, model }: Env): ServiceOptions['model'] {
  return {
    complete: createGatewayClient({
      apiKey: replies.apiKey,
      model: model.id,
      reasoningEffort: model.reasoningEffort,
      baseUrl: GATEWAY_BASE_URL,
      maxTokens: LIMITS.answerTokens,
    }),
    toolReasoningEffort: model.toolReasoningEffort,
  };
}

async function main(): Promise<void> {
  const env = loadEnv();
  const client = createClient();
  // Keys the bot holds are blanked out of everything Malachite gives back.
  const remoteToken = env.malachite?.url === undefined ? undefined : env.malachite.token;
  const secrets = [env.discordToken, env.replies.apiKey, remoteToken].filter((secret) => secret !== undefined);
  const malachite = env.malachite && new Malachite({ ...env.malachite, secrets });
  const cli = env.mlcPath === undefined ? undefined : new MlcCli({ command: env.mlcPath, env: process.env });
  const git = new Program({
    command: 'git',
    env: process.env,
    // git must fail, not ask, when the host has set up no credentials.
    set: { GIT_TERMINAL_PROMPT: '0' },
    notStarted: 'Could not run `git`. Install it on the machine the bot runs on.',
    timeoutMs: PUSH_TIMEOUT_MS,
  });
  if (env.ownerId === undefined) {
    console.warn('DISCORD_OWNER_ID is not set: nobody has the owner level, so nobody can be allowed to use the bot.');
  }
  const services: Services = await createServices(client, {
    databasePath: env.databasePath,
    profilesPath: join(dirname(env.databasePath), PROFILE_FOLDER),
    profilesOn: env.profilesOn,
    soul: { path: env.soulPath, examplePath: SOUL_EXAMPLE_FILE },
    skillsPath: SKILLS_FOLDER,
    ownerId: env.ownerId,
    model: gatewayModel(env),
    replyAgent: replyAgent(env, secrets),
    malachite,
    cli,
    push: cli && new GitPush(cli, git),
    shell: new Shell({ env: process.env, mlcPath: env.mlcPath, profilePath: env.bashProfilePath }),
  });
  const running = Object.assign(client, { services });

  for (const signal of ['SIGINT', 'SIGTERM'] satisfies NodeJS.Signals[]) {
    process.once(signal, (): void => {
      // A reply that is being posted is noted as posted before the database closes.
      running.services.agentChannels
        .stop()
        .then((): Promise<void> => running.services.store.close())
        .then(
        (): never => process.exit(0),
        (error: unknown): never => {
          console.error('Could not close the database:', error);
          process.exit(1);
        },
      );
    });
  }

  // The events register the slash commands in each server.
  await startIfApplicationFits(env.discordToken, fetch, async (): Promise<void> => {
    await running.start();
  });
}

main().catch((error: unknown): void => {
  if (error instanceof SeyfertError && error.metadata?.status === 401) {
    console.error('The bot could not start: Discord rejected the token. Check DISCORD_API_KEY in .env.');
  } else {
    console.error('The bot could not start:', error);
  }
  process.exit(1);
});
