import { onTestFinished, vi } from 'vitest';
import { OWNER } from '../fakeServer';
import type { ShownMessage } from '../shownMessage';
import { DiscordStandIn } from './discord';
import { type ModelRequest, ModelStandIn } from './gateway';
import { type ProgramOptions, type RunningProgram, startProgram } from './program';

/** How long something may take to come about: so long that a very busy computer gets there too. */
const PATIENCE_MS = 50_000;

/** How often it is looked for. */
const LOOK_EVERY_MS = 15;

/** How many lines at the end of the log are shown when something does not come about. */
const LAST_LINES = 25;

/** The made-up key for the model gateway. */
export const MODEL_KEY = 'made-up-gateway-key';

/** What a test can set. */
export interface WorldOptions {
  /** Settings of the program besides those it cannot start without, or in place of them. */
  settings?: ProgramOptions['settings'];
  /** Whether anyone may add the program's application to a server. */
  isPublic?: boolean;
  /** Whether Discord cannot be reached, as without an internet connection. */
  isOffline?: boolean;
}

/** The program and the stand-ins it works with. */
export interface World extends Pick<DiscordStandIn, 'post' | 'as'> {
  /** The program. */
  program: RunningProgram;
  /** The stand-in for Discord. */
  discord: DiscordStandIn;
  /** The stand-in for the model gateway. */
  model: ModelStandIn;
  /** The program's messages in a channel as they stand now, but for those that only one person sees. */
  shown: (channelId: string) => ShownMessage[];
  /** The same for its direct messages with a person. */
  direct: (userId: string) => ShownMessage[];
  /** A message of the program as it was posted, and then after each edit. */
  edits: (messageId: string) => readonly ShownMessage[];
  /**
   * Looks again and again until something is so, and gives what it found. When it does not come about, or cannot any
   * more because the program has ended, the error says what stood in the channels and what the program logged last.
   */
  until: <T>(look: () => T | undefined) => Promise<T>;
}

/** What there is to see when something did not come about. */
function picture({ program, discord, model, shown, direct }: World): string {
  const { general, staff } = discord.server;
  const lines = (title: string, messages: readonly ShownMessage[]): string[] => [
    `${title}:`,
    ...messages.map(({ content }: ShownMessage): string => `  ${JSON.stringify(content)}`),
  ];
  return [
    ...lines('In #general', shown(general.id)),
    ...lines('In #staff', shown(staff.id)),
    ...lines('To the owner', direct(OWNER.id)),
    `The model was asked ${model.requests.length} times, and ${model.requests.filter(({ closed }: ModelRequest) => closed).length} of them were closed.`,
    `The program ${program.ending() ? `has ended: ${JSON.stringify(program.ending())}` : 'runs'}. Its log ends with:`,
    ...program.log().trimEnd().split('\n').slice(-LAST_LINES),
  ].join('\n');
}

/**
 * Starts the program against a Discord and a model gateway of the test. When the test is over, however it went, the
 * program and both are ended, and the test fails if the program asked for anything they do not know.
 *
 * @param options The program's settings, and what its application is like.
 * @returns The program and ways to act on it.
 */
export async function startWorld({ settings, isPublic = false, isOffline = false }: WorldOptions = {}): Promise<World> {
  const problems: string[] = [];
  const failed = (what: string): void => void problems.push(what);
  onTestFinished((): void => {
    if (problems.length) throw new Error(`The program did what the test does not provide for:\n${problems.join('\n')}`);
  });
  const { discord, server: discordServer } = await DiscordStandIn.start(failed);
  onTestFinished(discordServer.close);
  if (isOffline) await discordServer.close();
  const { model, server: modelServer } = await ModelStandIn.start(failed);
  onTestFinished(modelServer.close);
  discord.isPublic = isPublic;
  const program = startProgram({
    settings: {
      DISCORD_API_KEY: discord.token,
      AI_GATEWAY_API_KEY: MODEL_KEY,
      DISCORD_OWNER_ID: OWNER.id,
      ...settings,
    },
    ports: { discord: discordServer.port, model: modelServer.port },
    refused: (what: string): void => failed(`It was refused: ${what}`),
  });
  onTestFinished(program.kill);

  const { messages, server } = discord;
  const shown = (channelId: string): ShownMessage[] => messages.shown(channelId);
  const world: World = {
    program,
    discord,
    model,
    post: discord.post.bind(discord),
    as: discord.as.bind(discord),
    shown,
    direct: (userId: string): ShownMessage[] => shown(server.directChannel(userId)),
    edits: (messageId: string): readonly ShownMessage[] => messages.edits(messageId),
    until: async <T>(look: () => T | undefined): Promise<T> => {
      const lookOnce = (): { found: T } | undefined => {
        // Read before looking: what it did right before it ended counts.
        const hasEnded = program.ending() !== undefined;
        const found = look();
        if (found) return { found };
        if (hasEnded) throw new Error('The program has ended.');
        return undefined;
      };
      try {
        const { found } = await vi.waitUntil(lookOnce, { timeout: PATIENCE_MS, interval: LOOK_EVERY_MS });
        return found;
      } catch (cause) {
        throw new Error(`This did not come about: ${look.toString()}\n${picture(world)}`, { cause });
      }
    },
  };
  return world;
}
