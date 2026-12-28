import type { AccessList, UsageLog } from '../access';
import type { Database } from '../database';
import type { UsageDay } from '../models/usageDay';
import { type Remembered, remembered } from '../remembered';
import type { Timings, TimingSummary } from '../timings';
import { type HereState, type Place, readHere } from './here';
import { type Kept, readKept } from './kept';
import { type MalachiteParts, type MalachiteState, readMalachite } from './malachiteState';
import type { ModelFacts } from './modelFacts';
import { type Part, readPart } from './part';
import { readServer, type ServerState, type ServerStateOptions } from './serverState';
import { readVersion } from './version';

/** What everybody used today. */
export interface TodayState {
  /** How many questions were asked. */
  readonly questions: number;
  /** How many people asked them. */
  readonly people: number;
  /** How many tokens the model read and wrote, also for what is no question, such as a translation. */
  readonly tokens: number;
}

/** What the host can switch on and off. */
export interface Switches {
  /** Whether the bot looks things up on the web. */
  readonly webSearch: boolean;
  /** Whether it listens to voice messages. */
  readonly voice: boolean;
  /** Whether it notes details about people. */
  readonly profiles: boolean;
  /** Whether a Malachite agent answers the owner. */
  readonly agentReplies: boolean;
}

/** What the status is gathered from. */
export interface StatusCheckOptions extends ServerStateOptions, MalachiteParts {
  /** What the bot keeps. */
  readonly database: Database;
  /** Says who the owner is: only they may see the status. */
  readonly access: Pick<AccessList, 'audience' | 'requireOwner'>;
  /** What everybody used. */
  readonly usage: Pick<UsageLog, 'since'>;
  /** How long the latest answers took. */
  readonly timings: Pick<Timings, 'summary'>;
  /** What is switched on. */
  readonly switches: Switches;
  /** What the host set about the models; what depends on it is not shown when absent. */
  readonly models?: ModelFacts;
  /** The clock, in milliseconds. */
  readonly now: () => number;
  /** Told, for the log, why a part could not be read. */
  readonly onError: (message: string, error: unknown) => void;
}

/** How the bot stands. */
export interface StatusReport extends Pick<StatusCheckOptions, 'switches' | 'models'> {
  /** Which version it is. */
  readonly version: Part<string>;
  /** Since when it runs, in milliseconds since 1970. */
  readonly startedAt: number;
  /** How long the latest answers took. */
  readonly timings: TimingSummary;
  /** What everybody used today. */
  readonly today: Part<TodayState>;
  /** Whether Malachite answers; absent when it is not set up. */
  readonly malachite?: MalachiteState;
  /** How much it keeps. */
  readonly kept: Part<Kept>;
  /** How it stands in the server. */
  readonly server: Part<ServerState>;
  /** Whether it can read and write where the owner asks. */
  readonly here: HereState;
}

/** Sums up what everybody used. */
function sumOf(days: readonly UsageDay[]): TodayState {
  return {
    questions: days.reduce((sum: number, { questions }: UsageDay): number => sum + questions, 0),
    people: days.filter(({ questions }: UsageDay): boolean => questions > 0).length,
    tokens: days.reduce(
      (sum: number, { promptTokens, completionTokens }: UsageDay): number => sum + promptTokens + completionTokens,
      0,
    ),
  };
}

/** Finds out how the bot stands, whenever the owner asks. It changes nothing. */
export class StatusCheck {
  /** When it was made, which is when the bot started. */
  private readonly startedAt: number;
  /** The version. It is that of the running program, so it is read once. */
  private readonly version: Remembered<string>;

  /**
   * @param options What the status is gathered from.
   */
  constructor(
    /** What the status is gathered from. */
    private readonly options: StatusCheckOptions,
  ) {
    const { now } = options;
    this.startedAt = now();
    this.version = remembered(readVersion, { freshMs: Infinity, staleMs: Infinity, now });
  }

  /**
   * Gathers the status, all parts at the same time.
   *
   * @param userId Who asks; the owner.
   * @param guildId The server they ask in.
   * @param place The channel they ask in.
   * @returns The status, after little more than two seconds at the latest. A part that failed or is late says so itself.
   */
  async read(userId: string, guildId: string, place: Place): Promise<StatusReport> {
    const { options, startedAt } = this;
    const { access, database, usage, timings, switches, models, onError } = options;
    access.requireOwner(userId);
    const [version, today, malachite, kept, server] = await Promise.all([
      readPart('the version', (): Promise<string> => this.version.get(), onError),
      readPart('what was used today', async (): Promise<TodayState> => sumOf(await usage.since(1)), onError),
      readMalachite(options, onError),
      readPart('what is kept', (): Promise<Kept> => readKept(database), onError),
      readPart('the server', (): Promise<ServerState> => readServer(options, guildId), onError),
    ]);
    const here = readHere(place);
    return { version, startedAt, timings: timings.summary(), today, switches, models, malachite, kept, server, here };
  }
}
