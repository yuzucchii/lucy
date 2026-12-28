import { Routes } from '@slipher/testing';
import { ChannelType, OverwriteType, PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { openDatabase } from '../../src/database';
import { BOT_PERMISSIONS } from '../../src/discord/invite';
import { STATUS_COLOURS } from '../../src/status';
import { AgentChannelStore } from '../../src/storage/agentChannelStore';
import { makeAgentChannel } from '../factories/agentChannel';
import { BOB, OWNER, setup, STRANGER, type TestWorld } from '../fakeDiscord';
import { lookAtStatus } from './lookAtStatus';

const { ManageRoles, ViewChannel } = PermissionFlagsBits;
const MAY_NOT_CHANGE = BOT_PERMISSIONS & ~ManageRoles;

let world: TestWorld;
afterEach(async () => {
  await world.close();
});

/** Starts a bot with its channel in the server, and gives the id of that. */
async function begin(botPermissions: bigint): Promise<string> {
  world = await setup({ botPermissions });
  await world.as(OWNER).run('init');
  const channels = await world.client.proxy.guilds(world.guild.id).channels.get();
  const lucy = channels.find(({ name }): boolean => name === 'lucy');
  if (!lucy) throw new Error('/init made no channel.');
  return lucy.id;
}

/** Has somebody let a person into a channel by hand, who then alone has an exception there. */
async function letIn(channelId: string, userId: string): Promise<void> {
  await world.client.guilds.channels.edit(world.guild.id, channelId, {
    permission_overwrites: [{ id: userId, type: OverwriteType.Member, allow: String(ViewChannel), deny: '0' }],
  });
}

/** Makes a channel that the bot has on record as an agent's. */
async function agentChannel(name: string): Promise<string> {
  const { id } = await world.client.guilds.channels.create(world.guild.id, { name, type: ChannelType.GuildText });
  const database = await openDatabase(world.databasePath);
  await new AgentChannelStore(database).save(
    makeAgentChannel({ channelId: id, guildId: world.guild.id, agentName: name }),
  );
  await database.close();
  return id;
}

describe('who sees the channel made with /init', () => {
  test('is not right once somebody was let in by hand, and /init mends it', async () => {
    const lucy = await begin(BOT_PERMISSIONS);
    expect((await lookAtStatus(world)).parts['This server']).toContain(`<#${lucy}>: the right people see it`);
    await letIn(lucy, STRANGER.id);

    const status = await lookAtStatus(world);

    expect(status.color).toBe(STATUS_COLOURS.toDo);
    expect(status.parts['This server']).toContain(`<#${lucy}>: who sees it is not right`);
    expect(status.description).toContain(
      `- The wrong people see <#${lucy}>, or not all of the right ones. Run /init.\n`,
    );
    // Looking changes nothing.
    expect((await lookAtStatus(world)).color).toBe(STATUS_COLOURS.toDo);
    await world.as(OWNER).run('init');
    expect((await lookAtStatus(world)).color).toBe(STATUS_COLOURS.good);
  });

  test('takes Manage Roles to be mended by the bot, which it says when it lacks that', async () => {
    const lucy = await begin(MAY_NOT_CHANGE);
    await letIn(lucy, STRANGER.id);

    const { description } = await lookAtStatus(world);

    expect(description).toContain('I lack Manage Roles.');
    expect(description).toContain('Give my role Manage Roles, then run /init.');
  });

  test('is not right while somebody who may chat is not let in, unless they are not in the server', async () => {
    await begin(BOT_PERMISSIONS);
    world.server.leave(STRANGER);
    await world.services.access.save(OWNER.id, { kind: 'user', id: STRANGER.id }, { level: 'member' });
    expect((await lookAtStatus(world)).color).toBe(STATUS_COLOURS.good);

    world.server.join(STRANGER);

    expect((await lookAtStatus(world)).color).toBe(STATUS_COLOURS.toDo);
  });

  test('is not right while a blocked person can come in with a role', async () => {
    const lucy = await begin(BOT_PERMISSIONS);
    const { access } = world.services;
    await access.save(
      OWNER.id,
      { kind: 'role', id: world.staffRole.id, guildId: world.guild.id },
      { level: 'member' },
    );
    await world.as(OWNER).run('init');
    expect((await lookAtStatus(world)).color).toBe(STATUS_COLOURS.good);

    // Straight into the list, without the channels following, as when Discord did not answer.
    await access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'blocked' });

    expect((await lookAtStatus(world)).parts['This server']).toContain(`<#${lucy}>: who sees it is not right`);
  });

  test('asks Discord for nobody who has an exception there already', async () => {
    await begin(BOT_PERMISSIONS);
    const before = world.bot.restCalls(Routes.fetchMember).length;

    await lookAtStatus(world);

    const asked = world.bot.restCalls(Routes.fetchMember).slice(before);
    expect(asked.map(({ params }): string => params.userId)).toEqual([world.client.botId]);
  });
});

describe('who sees the channels of agents', () => {
  test('is right for a private one, and a new start mends the others', async () => {
    await begin(BOT_PERMISSIONS);
    const builder = await agentChannel('builder');

    const { parts, description } = await lookAtStatus(world);
    expect(parts['This server']).toContain(`Agent channels: who sees <#${builder}> is not right`);
    expect(description).toContain('- The wrong people see agent channels, or not all of the right ones. Start me again.\n');

    await world.restart();
    await vi.waitFor(async (): Promise<void> => {
      expect((await lookAtStatus(world)).parts['This server']).toContain('Agent channels: the right people see them');
    });
  });
});
