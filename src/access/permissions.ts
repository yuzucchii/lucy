import { z } from 'zod';
import { type Permission, PERMISSIONS } from '../models/accessEntry';

/** What people see someone's place as, each level allowing more than the one before. */
export const LEVELS = ['member', 'admin', 'owner'] as const;

/** One of {@link LEVELS}. */
export type Level = (typeof LEVELS)[number];

/** Accepts one of {@link LEVELS}. */
export const levelSchema = z.enum(LEVELS);

const MEMBER: readonly Permission[] = ['chat', 'web', 'files', 'reminders'];

/** What each level allows before an entry adds to it or takes from it. */
const OF_LEVEL: Readonly<Record<Level, ReadonlySet<Permission>>> = {
  member: new Set(MEMBER),
  admin: new Set([...MEMBER, 'knowledge', 'status', 'agents']),
  owner: new Set(PERMISSIONS),
};

/**
 * What a level allows.
 *
 * @param level The level.
 * @returns Its permissions.
 */
export function permissionsOf(level: Level): ReadonlySet<Permission> {
  return OF_LEVEL[level];
}

/**
 * The most a role can give. Whoever may hand out a role in Discord decides who has it, so nothing is among these that
 * reaches the owner's computer or speaks for the server.
 */
export const ROLE_PERMISSIONS: ReadonlySet<Permission> = new Set(MEMBER);

/** How a permission is put to people. */
export interface PermissionText {
  /** Its short name. */
  readonly name: string;
  /** What someone who has it may do, in one sentence. */
  readonly sentence: string;
}

/** How each permission is put to people. */
export const PERMISSION_TEXTS: Readonly<Record<Permission, PermissionText>> = {
  chat: { name: 'Chat', sentence: 'Ask the bot questions and get answers.' },
  web: { name: 'Web search', sentence: 'Have the bot look things up on the web.' },
  files: { name: 'Files', sentence: 'Have the bot look at pictures, files and voice messages.' },
  reminders: { name: 'Reminders', sentence: 'Have the bot remind you of something later.' },
  knowledge: { name: 'Knowledge', sentence: 'Change what the bot knows about the server.' },
  status: { name: 'Status', sentence: 'See what the Malachite agents are doing.' },
  agents: { name: 'Agents', sentence: "Start Malachite agents on the owner's computer and give them work." },
};
