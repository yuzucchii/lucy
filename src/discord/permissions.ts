import { OverwriteType, PermissionFlagsBits } from 'seyfert';

/** Who wants what in which channel, as Discord describes it. */
export interface PermissionInput {
  /** The server, whose id is also the id of its `@everyone` role. */
  guildId: string;
  /** Who owns the server and may do everything. */
  ownerId: string;
  /** The member whose permissions are asked for. */
  memberId: string;
  /** The roles of that member. */
  memberRoleIds: readonly string[];
  /** The server's roles, with their permission bits as decimal text. */
  roles: readonly { id: string; permissions: string }[];
  /** The channel's exceptions for roles (type 0) and members (type 1). */
  overwrites: readonly { id: string; type: number; allow: string; deny: string }[];
}

type Overwrite = PermissionInput['overwrites'][number];

/** Every permission bit set. */
export const ALL_PERMISSIONS: bigint = ~0n;

/**
 * Discord's documented permission algorithm: https://discord.com/developers/docs/topics/permissions
 *
 * @param input The member, the server's roles and the channel's overwrites.
 * @returns The member's permission bits in the channel.
 */
export function channelPermissions(input: PermissionInput): bigint {
  if (input.memberId === input.ownerId) return ALL_PERMISSIONS;

  // The @everyone role has the guild's id.
  const roleIds = new Set([input.guildId, ...input.memberRoleIds]);
  let permissions = 0n;
  for (const role of input.roles) {
    if (roleIds.has(role.id)) permissions |= BigInt(role.permissions);
  }
  if (permissions & PermissionFlagsBits.Administrator) return ALL_PERMISSIONS;

  const everyone = input.overwrites.find((o: Overwrite): boolean => o.id === input.guildId);
  if (everyone) permissions = (permissions & ~BigInt(everyone.deny)) | BigInt(everyone.allow);

  let allow = 0n;
  let deny = 0n;
  for (const overwrite of input.overwrites) {
    if (overwrite.type !== OverwriteType.Role || overwrite.id === input.guildId || !roleIds.has(overwrite.id)) continue;
    allow |= BigInt(overwrite.allow);
    deny |= BigInt(overwrite.deny);
  }
  permissions = (permissions & ~deny) | allow;

  const own = input.overwrites.find(
    (o: Overwrite): boolean => o.type === OverwriteType.Member && o.id === input.memberId,
  );
  if (own) permissions = (permissions & ~BigInt(own.deny)) | BigInt(own.allow);
  return permissions;
}
