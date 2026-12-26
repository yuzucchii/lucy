import type { ActionRow, AttachmentBuilder, Button } from 'seyfert';

/** Nothing may ping: not @everyone, not roles, not people quoted from old messages. */
export const NO_MENTIONS = { parse: [] };

/** One message the bot sends. */
export interface Reply {
  /** Its text. */
  content: string;
  /** Files sent with it. */
  files?: AttachmentBuilder[];
  /** Buttons under it. */
  components?: ActionRow<Button>[];
  /** Keeps what is shown from pinging anyone. */
  allowed_mentions: typeof NO_MENTIONS;
}
