import { z } from 'zod';

const channelId = z.string().regex(/^\d{1,20}$/);
/** A Malachite message id, or empty. */
const messageId = z.string().regex(/^(msg_[0-9A-Z]{26})?$/);

/** Validates {@link SaveAgentChannelInput}. */
export const saveAgentChannelInputSchema = z.strictObject({
  channelId,
  guildId: channelId,
  agentName: z
    .string()
    .max(100)
    .regex(/^[a-z0-9_-]+$/),
  lastMessageId: messageId.nullable(),
});

/** Validates {@link FindAgentChannelInput}. */
export const findAgentChannelInputSchema = z.strictObject({ channelId });

/** Validates {@link AdvanceAgentChannelInput}. */
export const advanceAgentChannelInputSchema = z.strictObject({ channelId, lastMessageId: messageId });
