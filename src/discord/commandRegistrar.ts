import { createHash } from 'node:crypto';
import { ApplicationCommandType, SeyfertError, type UsingClient } from 'seyfert';
import { z } from 'zod';
import { type SerialQueue, serialQueue } from '../serialQueue';
import type { CommandRegistrationStore } from '../storage/commandRegistrationStore';
import { inviteUrl } from './invite';

/** The part of the bot the slash commands are registered through. */
export type RegistrarClient = Pick<UsingClient, 'applicationId' | 'commands' | 'logger' | 'proxy'>;

/** A server the bot is in. */
export interface JoinedGuild {
  /** Its id. */
  id: string;
  /** Its name. */
  name: string;
  /** When the bot joined it, in milliseconds since 1970. */
  joinedAt: number;
}

/** What the registrar works with. */
export interface CommandRegistrarOptions {
  /** Discord and the loaded commands. */
  client: RegistrarClient;
  /** What each server was last given. */
  store: CommandRegistrationStore;
}

/** A command as it is registered. */
interface Registered {
  /** Its name. */
  name: string;
  /** Whether people type it or find it in the menu of a message or a person. */
  type: ApplicationCommandType;
}

/** What is read of Discord's list of a server's commands. */
const heldSchema = z.array(z.object({ id: z.string().regex(/^\d+$/), name: z.string(), type: z.number() }));

/** How a log line lists commands. An entry of a menu is not typed, so it has no slash. */
function listed(commands: readonly Registered[]): string {
  return commands
    .map(({ name, type }: Registered): string =>
      type === ApplicationCommandType.Message || type === ApplicationCommandType.User ? name : `/${name}`,
    )
    .join(', ');
}

/**
 * Keeps the slash commands registered in each server the bot is in, where Discord shows them at once, and none
 * globally. A server is given them again only when they changed, when the bot has joined it anew, or when Discord
 * no longer has them all.
 *
 * Seyfert's `uploadCommands` is not used: with a cache file it also writes to every server in the cache, so one the
 * bot has left would fail the upload for all.
 */
export class CommandRegistrar {
  /** One upload at a time, so that nothing is sent twice. */
  private readonly inTurn: SerialQueue = serialQueue();
  /** The ids Discord gave the commands people type, by name, for each server. */
  private readonly ids = new Map<string, ReadonlyMap<string, string>>();

  /**
   * @param options Discord and the store.
   */
  constructor(
    /** Discord and the store. */
    private readonly options: CommandRegistrarOptions,
  ) {}

  /**
   * Writes a command so that people can click it in Discord, which then has it ready to send.
   *
   * @param guildId The server it is shown in; undefined outside of one.
   * @param command Its name, with that of its part: `remind me`.
   * @returns The command as Discord shows it, or its plain name while its id is not known.
   */
  mention(guildId: string | undefined, command: string): string {
    const [name = ''] = command.split(' ');
    const id = guildId === undefined ? undefined : this.ids.get(guildId)?.get(name);
    return id === undefined ? `/${command}` : `</${command}:${id}>`;
  }

  /**
   * Gives a server the commands, unless it has them. A failure is logged and tried again at the next start.
   *
   * @param guild The server.
   * @returns Whether the bot is new there and the commands are there for the first time. That is so once for each time
   *   it joins, however often the server is named.
   */
  register({ id, name, joinedAt }: JoinedGuild): Promise<boolean> {
    const { client, store } = this.options;
    const server = `server "${name}" (${id})`;
    return this.inTurn(async (): Promise<boolean> => {
      // In the order of their names: that of the files they are loaded from says nothing.
      const body = client.commands.values
        .map((command) => command.toJSON())
        .sort((a, b): number => a.name.localeCompare(b.name));
      try {
        const { applicationId } = client;
        const commands = client.proxy.applications(applicationId).guilds(id).commands;
        const digest = createHash('sha256').update(JSON.stringify([applicationId, body])).digest('hex');
        const had = await store.ofGuild(id);
        if (had?.digest === digest && had.joinedAt === joinedAt) {
          // The record says what was sent, not what Discord still has.
          const answer = await commands.get();
          this.remember(id, answer);
          const held = new Set(answer.map((command): string => command.name));
          const missing = body.filter((command): boolean => !held.has(command.name));
          if (!missing.length) {
            client.logger.info(`Already registered in ${server}: ${listed(body)}`);
            return false;
          }
          client.logger.warn(`Discord no longer has ${listed(missing)} in ${server}; registering again.`);
        }
        const answer = await commands.put({ body });
        await store.save({ guildId: id, digest, joinedAt });
        this.remember(id, answer);
        client.logger.info(`Registered in ${server}: ${listed(body)}`);
        return had?.joinedAt !== joinedAt;
      } catch (error) {
        this.report(server, listed(body), error);
        return false;
      }
    });
  }

  /**
   * Removes the commands registered globally, as earlier versions did: they would show next to the servers' own.
   *
   * @returns Once they are gone, or the failure is logged.
   */
  async removeGlobal(): Promise<void> {
    const { client } = this.options;
    await this.inTurn(async (): Promise<void> => {
      try {
        const global = client.proxy.applications(client.applicationId).commands;
        const registered = await global.get();
        if (!registered.length) return;
        await global.put({ body: [] });
        client.logger.info(`Removed the global copies of: ${listed(registered)}`);
      } catch (error) {
        client.logger.error('Could not remove the globally registered commands, so some may show twice:', error);
      }
    });
  }

  /** Keeps the ids of the commands people type. Entries of menus cannot be mentioned, and may have the same names. */
  private remember(guildId: string, answer: unknown): void {
    const { success, data } = heldSchema.safeParse(answer);
    if (!success) {
      this.options.client.logger.warn(
        `Could not read the ids of the commands in server ${guildId}, so they cannot be clicked in /help.`,
      );
      return;
    }
    const typed = data.filter(({ type }): boolean => type === ApplicationCommandType.ChatInput);
    this.ids.set(guildId, new Map(typed.map(({ name, id }): [string, string] => [name, id])));
  }

  /** Logs why a server did not get the commands, saying what to do where that is known. */
  private report(server: string, commands: string, error: unknown): void {
    const { applicationId, logger } = this.options.client;
    const metadata = error instanceof SeyfertError ? error.metadata : undefined;
    // Discord's own words where it answered: printing the error object would cut its details off.
    const answer: unknown = metadata?.status === undefined ? error : metadata.detail;
    if (metadata?.status === 403) {
      logger.error(
        `Discord refused to register the slash commands in ${server}. That happens when the bot was added without the applications.commands scope: open ${inviteUrl(applicationId)}, add it to that server again and restart the bot. Discord's answer:`,
        answer,
      );
    } else if (metadata?.status === 400) {
      logger.error(
        `Discord rejected a command, so ${server} did not get the slash commands. It counts them from 0, in this order: ${commands}. Discord's answer:`,
        answer,
      );
    } else {
      logger.error(`Could not register the slash commands in ${server}; the next start tries again:`, answer);
    }
  }
}
