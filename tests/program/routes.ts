import type { ApiChannel, ApiMember, ApiMessage, ApiRole, WorldData } from '@slipher/testing';
import { z } from 'zod';
import { BOT, type FakeServer } from '../fakeServer';
import type { Interactions } from './interactions';
import type { Asked } from './localServer';
import { DiscordRefusal, type Messages } from './messages';

/** Where Discord's API starts. */
const API = '/api/v10';

/** A command as the program registers it, with an id once it is registered. */
export const commandSchema = z.looseObject({
  name: z.string(),
  type: z.number().default(1),
  get options() {
    return z.array(optionSchema).optional();
  },
});

const optionSchema = z.looseObject({
  name: z.string(),
  type: z.number(),
  get options() {
    return z.array(optionSchema).optional();
  },
});

/** A command as the program registers it. */
export type RegisteredCommand = z.infer<typeof commandSchema> & { id: string };

/** What the routes read and change. */
export interface DiscordState {
  /** The token the program has to come with. */
  readonly token: string;
  /** Whether anyone may add the program's application to a server. */
  readonly isPublic: boolean;
  /** The server with its people and channels. */
  readonly server: FakeServer;
  /** The messages. */
  readonly messages: Messages;
  /** What people do with commands and buttons. */
  readonly interactions: Interactions;
  /** The commands the server has. */
  commands: RegisteredCommand[];
}

/** Answers a request: with JSON, or with nothing to say. The parts of the path come by the names the route gives them. */
type Handler = (part: (name: string) => string, asked: Asked) => object | undefined;

const recipientSchema = z.object({ recipient_id: z.string() });

/** The routes the program uses, by method and path. */
function table(discord: DiscordState): readonly (readonly [method: string, path: string, handler: Handler])[] {
  const { server, messages, interactions } = discord;
  const known = (): WorldData => server.world().world.build();
  return [
    [
      'GET',
      '/applications/@me',
      (): object => ({ id: BOT, name: 'helper', bot_public: discord.isPublic, interactions_endpoint_url: null }),
    ],
    [
      'GET',
      '/gateway/bot',
      (): object => ({
        url: 'wss://gateway.discord.gg',
        shards: 1,
        session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 },
      }),
    ],
    // No version of the program registers any for all servers these days.
    ['GET', '/applications/:application/commands', (): object => []],
    ['GET', '/applications/:application/guilds/:guild/commands', (): object => discord.commands],
    [
      'PUT',
      '/applications/:application/guilds/:guild/commands',
      (_part: unknown, { body }: Asked): object => {
        discord.commands = z
          .array(commandSchema)
          .parse(body)
          .map((command, i: number): RegisteredCommand => ({ ...command, id: String(9_000_000_000_000_000_00n + BigInt(i)) }));
        return discord.commands;
      },
    ],
    ['GET', '/guilds/:guild/roles', (): object => known().roles.map(({ role }: { role: ApiRole }): ApiRole => role)],
    [
      'GET',
      '/guilds/:guild/channels',
      (part): object => known().channels.filter(({ guild_id: guildId }: ApiChannel) => guildId === part('guild')),
    ],
    [
      'GET',
      '/guilds/:guild/members/:user',
      (part): object => {
        const entry = known().members.find(({ member }: { member: ApiMember }) => member.user.id === part('user'));
        if (!entry) throw new DiscordRefusal(404, 10007, 'Unknown Member');
        return entry.member;
      },
    ],
    [
      'POST',
      '/users/@me/channels',
      (_part: unknown, { body }: Asked): object =>
        server.channel(server.directChannel(recipientSchema.parse(body).recipient_id)),
    ],
    ['GET', '/channels/:channel', (part): object => server.channel(part('channel'))],
    ['POST', '/channels/:channel/typing', (): undefined => undefined],
    [
      'GET',
      '/channels/:channel/messages',
      (part, { query }: Asked): object => {
        const before = query.get('before');
        const after = query.get('after');
        const found = messages
          .in(part('channel'))
          .filter(({ id }: ApiMessage) => before === null || BigInt(id) < BigInt(before))
          .filter(({ id }: ApiMessage) => after === null || BigInt(id) > BigInt(after));
        const limit = Number(query.get('limit') ?? 50);
        // Those next to the message that is named, the latest first either way.
        return after === null ? found.slice(0, limit) : found.slice(-limit);
      },
    ],
    [
      'POST',
      '/channels/:channel/messages',
      (part, { body }: Asked): object => messages.create(part('channel'), body),
    ],
    [
      'PATCH',
      '/channels/:channel/messages/:message',
      (part, { body }: Asked): object => messages.edit(part('message'), body),
    ],
    [
      'POST',
      '/interactions/:interaction/:token/callback',
      (part, { body, query }: Asked): object | undefined => {
        const answer = interactions.answer(part('token'), body);
        return query.get('with_response') === 'true' ? answer : undefined;
      },
    ],
    [
      'PATCH',
      '/webhooks/:application/:token/messages/:message',
      (part, { body }: Asked): object =>
        messages.edit(interactions.messageOf(part('token'), decodeURIComponent(part('message'))), body),
    ],
  ];
}

/**
 * Makes what answers the program's requests to Discord's API.
 *
 * @param discord What the routes read and change.
 * @returns It. What it gives is the answer as JSON, or undefined for one without a body. It throws a
 *   {@link DiscordRefusal} for what Discord would refuse, and another error for a route it does not know.
 */
export function discordRoutes(discord: DiscordState): (asked: Asked) => object | undefined {
  const routes = table(discord).map(([method, pathname, handler]) => ({
    method,
    pattern: new URLPattern({ pathname: API + pathname }),
    handler,
  }));
  return (asked: Asked): object | undefined => {
    const { method, path, headers } = asked;
    // An interaction's own token is in the path of what answers it.
    const needsToken = !/^\/api\/v10\/(?:interactions|webhooks)\//.test(path);
    if (needsToken && headers.authorization !== `Bot ${discord.token}`) {
      throw new DiscordRefusal(401, 0, '401: Unauthorized');
    }
    for (const route of routes) {
      const groups = route.method === method ? route.pattern.exec({ pathname: path })?.pathname.groups : undefined;
      if (!groups) continue;
      const part = (name: string): string => z.string(`The route has no part ${name}.`).parse(groups[name]);
      return route.handler(part, asked);
    }
    throw new Error('the Discord of the test does not know this route');
  };
}
