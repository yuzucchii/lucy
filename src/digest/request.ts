import type { Actor } from '../access';

/** Who wants to be told something about messages, and where they asked. */
export interface DigestRequest {
  /** The server. */
  readonly guildId: string;
  /** The channel or thread they asked in. */
  readonly channelId: string;
  /** Who asks, with the roles they asked with: these decide which messages may be read for them. */
  readonly asker: Actor & { readonly name: string };
}
