import type { ApiChannel, DispatchResult } from '@slipher/testing';
import { z } from 'zod';
import type { ModelFacts } from '../../src/status';
import { OWNER, type TestWorld } from '../fakeDiscord';

/** Models as a host may have set them. */
export const MODELS: ModelFacts = {
  model: 'fake/quick',
  fallbacks: ['fake/spare'],
  dataPolicy: 'no-training',
  transcribeModel: 'fake/ears',
};

const embedSchema = z.object({
  title: z.string(),
  color: z.number(),
  description: z.string(),
  fields: z.array(z.object({ name: z.string(), value: z.string() })),
});
const answerSchema = z.object({ embeds: z.tuple([embedSchema]), allowed_mentions: z.object({ parse: z.tuple([]) }) });

/** The status as the owner sees it. */
export interface ShownStatus {
  /** Its title. */
  title: string;
  /** Its colour. */
  color: number;
  /** What stands above the parts. */
  description: string;
  /** The parts by their names. */
  parts: Readonly<Record<string, string>>;
  /** All that can be read in it, as Discord shows it from top to bottom. */
  text: string;
  /** How long it took, in milliseconds. */
  tookMs: number;
}

/** Where the owner asks, and what the bot may do there. */
export interface AskedIn {
  /** The channel; the general one when absent. */
  channel?: ApiChannel;
  /** The bot's permissions there, as Discord sends them along; all when absent. */
  permissions?: bigint;
}

/**
 * Has the owner run `/status`.
 *
 * @param world The server.
 * @param options Where, and what the bot may do there.
 * @returns What they see. Throws when that is no single embed that pings nobody.
 */
export async function lookAtStatus(
  world: TestWorld,
  { channel = world.general, permissions }: AskedIn = {},
): Promise<ShownStatus> {
  const began = performance.now();
  const result: DispatchResult = await world.bot.slash({
    name: 'status',
    user: OWNER,
    guildId: world.guild.id,
    channel,
    permissions: permissions === undefined ? undefined : String(permissions),
  });
  const tookMs = performance.now() - began;
  const { title, color, description, fields } = answerSchema.parse(result.edits.at(-1)).embeds[0];
  const parts = Object.fromEntries(fields.map(({ name, value }): [string, string] => [name, value]));
  const text = [title, description, ...fields.map(({ name, value }): string => `\n${name}\n${value}`)].join('\n');
  return { title, color, description, parts, text, tookMs };
}
