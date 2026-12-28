import type { UsingClient } from 'seyfert';
import { isRefusedForGood } from '../reminders/discordRefusal';
import type { JoinedGuild } from './commandRegistrar';
import { inviteUrl, missingPermissions, type NeededPermission } from './invite';
import { viewServer } from './privateChannels';
import { displayName } from './record';
import { NO_MENTIONS } from './reply';

/** How many questions the introduction shows. */
const EXAMPLES = 4;

/** What the owner does first in a new server, and what each step brings. */
const NEXT_STEPS: readonly (readonly [command: string, brings: string])[] = [
  ['/init', 'makes a private channel where I answer without being mentioned'],
  ['/access add', "lets people use me: I don't answer anyone you haven't added"],
  ['/know add', 'teaches me a fact about the server, such as the wifi password, so that I can answer with it'],
];

/** What people ask, as they would write it. What takes something the host has switched off is left out. */
function examples({ ownTools, voice }: UsingClient['services']): string[] {
  return [
    '“What did we decide about the trip?”',
    '“Remind me tomorrow at 9 to call mum”',
    ...(ownTools.web.length ? ['“Will it rain in Hamburg tomorrow?”'] : []),
    ...(voice ? ['“How do I get wax out of a tablecloth?”, spoken as a voice message'] : []),
    '“What can I cook with eggs, rice and spinach?”',
    '“Help me word an invitation to a birthday party”',
  ].slice(0, EXAMPLES);
}

/** What the bot says first in the channel that is its own. */
function introduction({ me, services }: UsingClient): string {
  return [
    `Hi, I'm ${displayName(me)}.`,
    'Everyone who was let into this channel can simply write here, and I answer without a mention.',
    '',
    'Things people ask me:',
    ...examples(services).map((example: string): string => `- ${example}`),
    '',
    '`/help` shows the rest, and `/profile view` what I have noted about you.',
  ].join('\n');
}

/**
 * Has the bot introduce itself in the channel `/init` has just made.
 *
 * @param client The bot.
 * @param channelId The channel.
 * @returns Whether the introduction is there. When Discord did not take it, the log says why.
 */
export async function introduce(client: UsingClient, channelId: string): Promise<boolean> {
  try {
    await client.messages.write(channelId, { content: introduction(client), allowed_mentions: NO_MENTIONS });
    return true;
  } catch (error) {
    client.logger.error(`Could not post the introduction in channel ${channelId}:`, error);
    return false;
  }
}

/** What the bot was not given in a server. When Discord does not say, nothing is known to be missing. */
async function lackedIn(client: UsingClient, { id }: JoinedGuild, server: string): Promise<NeededPermission[]> {
  try {
    const { held } = await viewServer(client, id, { users: [], roles: [], shutOut: [] });
    return missingPermissions(held);
  } catch (error) {
    client.logger.warn(`Could not look up which permissions I have in ${server}:`, error);
    return [];
  }
}

/** The direct message to the owner about a new server. */
function nextSteps({ name }: JoinedGuild, lacked: readonly NeededPermission[], invite: string): string {
  const lines = [
    // As code, nothing in the name is markup, a link or a mention.
    `I'm now in \`${name.replaceAll('`', "'")}\`. Three steps there, and people can start asking me things:`,
    ...NEXT_STEPS.map(([command, brings], i: number): string => `${i + 1}. \`${command}\` ${brings}.`),
  ];
  if (lacked.length) {
    lines.push(
      '',
      'I was not given all the permissions I need there:',
      ...lacked.map((one: NeededPermission): string => `- **${one.name}**: I need it to ${one.purpose}.`),
      `Switch them on for my role in the server settings, or add me again with this link: <${invite}>`,
    );
  }
  return lines.join('\n');
}

/**
 * Tells the owner what to do next in a server the bot has just been added to: in a direct message, and in the log when
 * there is no owner or the message does not reach them.
 *
 * @param client The bot.
 * @param guild The server.
 * @returns Once it is told. A failure is logged and never thrown.
 */
export async function tellNextSteps(client: UsingClient, guild: JoinedGuild): Promise<void> {
  const { logger, services } = client;
  const server = `server "${guild.name}" (${guild.id})`;
  const invite = inviteUrl(client.applicationId);
  const lacked = await lackedIn(client, guild, server);
  const { users } = services.access.audience(guild.id, 'chat');
  const ownerId = users.find((userId: string): boolean => services.access.isOwner(userId));
  let reason = 'There is no owner to tell, and only the owner can take the next steps: set DISCORD_OWNER_ID and restart me.';
  if (ownerId !== undefined) {
    try {
      await client.users.write(ownerId, { content: nextSteps(guild, lacked, invite), allowed_mentions: NO_MENTIONS });
      return;
    } catch (error) {
      reason = 'My direct message with the next steps did not reach the owner.';
      // Whoever takes no direct messages has decided that; anything else is a fault to look into.
      if (!isRefusedForGood(error)) logger.error('Could not send the owner a direct message:', error);
    }
  }
  const steps = NEXT_STEPS.map(([command, brings]): string => `${command} ${brings}`).join('; ');
  logger.warn(`I was added to ${server}. ${reason} They are: ${steps}.`);
  if (!lacked.length) return;
  const names = lacked.map((one: NeededPermission): string => `${one.name} (to ${one.purpose})`).join(', ');
  logger.warn(`In ${server} I lack these permissions: ${names}. Give them to my role, or add me again: ${invite}`);
}
