import { z } from 'zod';

const snowflake = z.string().regex(/^\d{1,20}$/);

/** Validates {@link SaveLucyChannelInput}. */
export const saveLucyChannelInputSchema = z.strictObject({ guildId: snowflake, channelId: snowflake });

/** Validates {@link FindGuildLucyChannelInput}. */
export const findGuildLucyChannelInputSchema = z.strictObject({ guildId: snowflake });

/** Validates {@link FindLucyChannelInput}. */
export const findLucyChannelInputSchema = z.strictObject({ channelId: snowflake });
