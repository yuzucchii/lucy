import { apiRole, type ApiRole, Routes } from '@slipher/testing';
import { CacheFrom, GatewayIntentBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AccessList } from '../../src/access';
import { type Database, openDatabase } from '../../src/database';
import { getAccessEntries } from '../../src/models/accessEntry';
import { type AuditEvent, getLatestAuditEvents } from '../../src/models/auditEvent';
import { ALICE, BOB, BOT, OWNER, setup, type TestWorld } from '../fakeDiscord';

const HOUR = 60 * 60_000;
/** Another server the bot is in, and a role of it. */
const ELSEWHERE = '650000000000000001';
const FOREIGN = '650000000000000002';
const DOWN = { status: 503, message: 'Service Unavailable' };

describe('the entry of a role that is deleted in Discord', () => {
  let world: TestWorld;
  let now: number;

  beforeEach(async () => {
    now = Date.UTC(2026, 5, 1, 12);
    world = await setup({ now: () => now, allowed: [[ALICE, 'member']] });
    await allow(world.staffRole);
    await allow({ id: FOREIGN }, ELSEWHERE);
  });
  afterEach(() => world.close());

  const allow = async ({ id }: Pick<ApiRole, 'id'>, guildId: string = world.guild.id, hours?: number): Promise<void> => {
    const expiresAt = hours === undefined ? null : now + hours * HOUR;
    await world.services.access.save(OWNER.id, { kind: 'role', id, guildId }, { level: 'member', expiresAt });
  };
  /** Whom the entries that count are about. */
  const listed = (): string[] =>
    world.services.access
      .list(OWNER.id)
      .map(({ subjectId }) => subjectId)
      .sort();
  const all = (): string[] => [ALICE.id, FOREIGN, world.staffRole.id].sort();
  const withoutStaff = (): string[] => [ALICE.id, FOREIGN].sort();
  const removals = async (): Promise<AuditEvent[]> =>
    (await world.services.audit.latest(100)).filter(({ action }) => action === 'access-removed');
  /** Discord tells the bot of a server in which it cannot reach anything for now. */
  const outage = async (server: object): Promise<void> => {
    // The mock says that it cannot keep what this event tells.
    const said = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    await world.bot.emit('RAW_GUILD_CREATE', { id: world.guild.id, unavailable: true, ...server });
    said.mockRestore();
  };

  test('goes at once while the bot runs, and nobody else\'s does', async () => {
    const bob = { id: BOB.id, roleIds: [world.staffRole.id] };
    expect(listed()).toEqual(all());
    expect(world.services.access.can(bob, 'chat')).toBe(true);

    await world.server.deleteRole(world.staffRole);

    expect(listed()).toEqual(withoutStaff());
    expect(world.services.access.can(bob, 'chat')).toBe(false);
    await world.restart();
    expect(listed()).toEqual(withoutStaff());
  });

  test('goes also when the bot does not remember the role', async () => {
    await world.client.cache.roles?.remove(world.staffRole.id, world.guild.id);

    await world.server.deleteRole(world.staffRole);

    expect(listed()).toEqual(withoutStaff());
  });

  test('stays when another role is deleted', async () => {
    await world.server.deleteRole(apiRole({ id: '650000000000000003' }));

    expect(listed()).toEqual(all());
    expect(await removals()).toEqual([]);
  });

  test('goes after the next start when the role was deleted while the bot was stopped', async () => {
    await world.restart(() => world.server.deleteRole(world.staffRole));
    expect(listed()).toEqual(all());

    await world.server.announce();

    expect(listed()).toEqual(withoutStaff());
  });

  test('goes after a lost connection, though the bot still remembers the role', async () => {
    await world.restart(() => world.server.deleteRole(world.staffRole));
    // A new session in the same process: Seyfert adds what Discord names to its cache and takes nothing out.
    // With the intent the bot has, Seyfert answers from there unless it is told to ask.
    world.client.cache.intents = GatewayIntentBits.Guilds;
    await world.client.cache.roles?.set(CacheFrom.Test, world.staffRole.id, world.guild.id, world.staffRole);

    await world.server.announce();

    expect(listed()).toEqual(withoutStaff());
  });

  test('stays as long as the role is there', async () => {
    await world.server.announce();

    expect(listed()).toEqual(all());
    expect(await removals()).toEqual([]);
  });

  test('is recorded as removed by the bot, once, which /access log shows', async () => {
    await world.server.deleteRole(world.staffRole);
    await world.server.announce();

    expect(await removals()).toEqual([
      expect.objectContaining({ actorId: BOT, subject: `<@&${world.staffRole.id}>`, detail: 'member' }),
    ]);
    const owner = world.as(OWNER);
    await owner.run('access log');
    expect(owner.sees().at(-1)?.embeds[0]?.description).toContain(
      `<@${BOT}> removed the entry of <@&${world.staffRole.id}>: member`,
    );
  });

  test('goes from the database too when it has run out, which is no removal to record', async () => {
    const brief = apiRole({ id: '650000000000000004' });
    await allow(brief, world.guild.id, 1);
    now += 2 * HOUR;

    await world.server.deleteRole(brief);
    // An entry that has run out counts again once the clock is set back: only one that is gone does not.
    now -= 2 * HOUR;

    expect(listed()).toEqual(all());
    expect(await removals()).toEqual([]);
  });

  test('stays while the server is unavailable, whatever Discord says of it', async () => {
    await world.restart(() => world.server.deleteRole(world.staffRole));

    await outage({});
    await outage({ name: 'Home', joined_at: '2026-01-01T00:00:00.000Z', roles: [] });

    expect(listed()).toEqual(all());
  });

  test('stays when Discord does not say which roles there are, which is logged', async () => {
    await world.restart(() => world.server.deleteRole(world.staffRole));
    const error = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const answersAgain = world.bot.rest.fail(Routes.fetchRoles, DOWN);

    await world.server.announce();
    expect(listed()).toEqual(all());
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('Could not check for deleted roles'),
      expect.anything(),
    );

    answersAgain();
    await world.server.announce();
    expect(listed()).toEqual(withoutStaff());
  });

  test('goes also when the slash commands cannot be registered, and they are registered when it cannot go', async () => {
    await world.restart(() => world.server.deleteRole(world.staffRole));
    const error = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const register = vi.spyOn(world.services.registrar, 'register');
    const forget = vi.spyOn(world.services.access, 'forgetGoneRoles');

    forget.mockRejectedValueOnce(new Error('the database is busy'));
    await world.server.announce();
    expect(register).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Could not check for deleted roles'), expect.any(Error));
    expect(listed()).toEqual(all());

    register.mockRejectedValueOnce(new Error('no commands'));
    // The mock throws what the event failed with, which Seyfert logs.
    await expect(world.server.announce()).rejects.toThrow('no commands');
    expect(listed()).toEqual(withoutStaff());
  });

  test('asks Discord nothing for a server none of whose roles has an entry', async () => {
    await world.services.access.remove(OWNER.id, { kind: 'role', id: world.staffRole.id, guildId: world.guild.id });

    // The first time the server is new, and the bot looks up what it may do there.
    await world.server.announce();
    const before = world.bot.restCalls(Routes.fetchRoles).length;

    await world.server.announce();

    expect(world.bot.restCalls(Routes.fetchRoles)).toHaveLength(before);
  });
});

describe('what the access list forgets by itself', () => {
  const HOME = '650000000000000005';
  const GONE = '650000000000000006';
  const THERE = '650000000000000007';
  let database: Database;
  let access: AccessList;

  const role = (id: string, guildId: string = HOME) => ({ kind: 'role', id, guildId }) as const;
  /** Whom the entries in the database are about. */
  const stored = async (): Promise<string[]> =>
    (await database.run((db) => getAccessEntries(db))).map(({ subjectId }) => subjectId).sort();

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    access = await AccessList.open(database, OWNER.id);
    for (const subject of [role(GONE), role(THERE), role(FOREIGN, ELSEWHERE), { kind: 'user', id: ALICE.id } as const]) {
      await access.save(OWNER.id, subject, { level: 'member' });
    }
  });
  afterEach(() => database.close());

  test('are the entries of all roles of a server that it no longer has, also in the database', async () => {
    await access.forgetGoneRoles(BOT, HOME, async () => [HOME, THERE]);

    expect(await stored()).toEqual([ALICE.id, FOREIGN, THERE].sort());
    const [latest] = await database.run((db) => getLatestAuditEvents(db, { limit: 1 }));
    expect(latest).toMatchObject({ actorId: BOT, action: 'access-removed', subject: `<@&${GONE}>`, detail: 'member' });
  });

  test('is nothing when no role at all was found', async () => {
    await access.forgetGoneRoles(BOT, HOME, async () => []);

    expect(await stored()).toEqual([ALICE.id, FOREIGN, GONE, THERE].sort());
  });

  test('is never a person, or a role of another server, even when it is told their id', async () => {
    expect(await access.forgetRole(BOT, HOME, ALICE.id)).toBe(false);
    expect(await access.forgetRole(BOT, HOME, FOREIGN)).toBe(false);

    expect(await stored()).toEqual([ALICE.id, FOREIGN, GONE, THERE].sort());
  });

  test('is no role that was made and given an entry while Discord was asked', async () => {
    const NEW = '650000000000000008';

    await access.forgetGoneRoles(BOT, HOME, async () => {
      await access.save(OWNER.id, role(NEW), { level: 'member' });
      return [HOME, THERE];
    });

    expect(await stored()).toEqual([ALICE.id, FOREIGN, THERE, NEW].sort());
  });

  test('lets nobody else around the owner: whoever is not the owner still cannot change anything', async () => {
    await expect(access.remove(BOT, role(GONE))).rejects.toThrow('Only the owner');
    await expect(access.save(BOT, role(GONE), { level: 'member' })).rejects.toThrow('Only the owner');

    expect(await stored()).toContain(GONE);
  });
});
