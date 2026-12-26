import type { ChannelInfo } from '../storage/messageStore';
import type { Detail } from './detail';

/** Who will see what is about to be said. */
export interface Audience {
  /** The server. */
  guildId: string;
  /** The channels the person asking may read. */
  readable: ReadonlySet<string>;
  /** The channels every member of the server may read. */
  open: ReadonlySet<string>;
  /** The recorded channels of the server, by id. */
  channels: ReadonlyMap<string, ChannelInfo>;
  /** The channel the answer is posted in; absent when only the person asking sees it. */
  destination?: string;
}

/**
 * The details that may be said to this audience: a detail stays as visible as the channel it was said in. The
 * person asking must be able to read that channel, and so must everyone who sees the answer: it is posted in that
 * channel or a thread of it, or every member may read the channel, or nobody but the person asking sees it.
 *
 * @param details What is noted.
 * @param audience Who will see it.
 * @returns The details they may see.
 */
export function visibleDetails(details: readonly Detail[], audience: Audience): Detail[] {
  const { guildId, readable, open, channels, destination } = audience;
  return details.filter(
    (detail: Detail): boolean =>
      detail.guildId === guildId &&
      readable.has(detail.channelId) &&
      (destination === undefined ||
        destination === detail.channelId ||
        channels.get(destination)?.threadParentId === detail.channelId ||
        open.has(detail.channelId)),
  );
}
