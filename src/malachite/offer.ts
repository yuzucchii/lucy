import type { AccessList, Actor } from '../access';
import { MALACHITE_WAIT_MS } from '../config';
import type { Abilities } from '../context/buildContext';
import { inTime } from '../inTime';
import { Refusal } from '../refusal';
import type { DiscoveredTool } from './client';
import type { MalachiteGate } from './gate';

/** What of Malachite the model is given to answer someone. */
export interface MalachiteOffer {
  /** What it is told that it can do. */
  readonly abilities: Abilities;
  /** The tools. */
  readonly tools: readonly DiscoveredTool[];
  /** What it must know about tools that are missing. */
  readonly notes: readonly string[];
}

/** How the tools are asked for. */
export interface OfferOptions {
  /** Whether a quick answer is wanted rather than one with Malachite. */
  readonly quick?: boolean;
  /** Fires when the answer is no longer wanted. Loading the tools goes on, because the next one may want them. */
  readonly signal?: AbortSignal;
  /**
   * Told once of each load that fails or is late, also when it fails after nobody waits any more. The tools it did not
   * hit are given all the same. What caused a {@link Refusal} can hold a path or a token.
   */
  readonly onError: (error: unknown) => void;
}

/** Tools, with a gap for each that is not set up. */
type Offered = readonly (DiscoveredTool | undefined)[];

/** What it is given when it answers without Malachite. */
const without = (abilities: Abilities): MalachiteOffer => ({ abilities, tools: [], notes: [] });

/** What is said when tools are not there in time. */
const lateNote = (what: string): string =>
  `${what} did not answer within ${MALACHITE_WAIT_MS / 1_000} seconds, so its tools are missing from this answer. The next question may have them.`;

/**
 * Says what of Malachite the model may use for someone: nothing unless they may see what agents do. A Malachite that
 * hangs holds up nobody for longer than {@link MALACHITE_WAIT_MS}. The bot's own shell comes with it, and is there for
 * the owner of a bot without Malachite too.
 *
 * @param gate The way to Malachite.
 * @param access Who may do what.
 * @param asker Who asks.
 * @param options Whether they want it quick, what stops it, and who hears of failures.
 * @returns The tools and what the model must know about them. Rejects with the signal's reason once that has fired.
 */
export async function offerMalachite(
  gate: MalachiteGate,
  access: AccessList,
  asker: Actor,
  { quick = false, signal, onError }: OfferOptions,
): Promise<MalachiteOffer> {
  const userId = asker.id;
  if (!access.can(asker, 'status')) return without('chat-only');
  if (!gate.isSetUp()) {
    const shell = quick ? undefined : gate.shellTool(userId);
    return shell ? { abilities: 'shell', tools: [shell], notes: [] } : without('not-set-up');
  }
  if (quick) return without('quick');
  const granted = access.isOwner(userId) ? 'tools' : gate.mayGiveWork(userId) ? 'admin-tools' : 'admin-status';
  // These two need no Malachite, so there is nothing to wait for.
  const own: Offered = [gate.pushTool(userId), gate.shellTool(userId)];
  const soon = async (what: string, load: () => Promise<Offered>): Promise<Offered> => {
    const loading = load();
    // Told as soon as it happens: by then the answer can have gone without these tools, or have been stopped.
    loading.catch(onError);
    const loaded = await inTime(loading, MALACHITE_WAIT_MS, { signal });
    if (loaded) return loaded;
    const late = new Refusal(lateNote(what));
    onError(late);
    throw late;
  };
  // The command line and MCP are reached separately, at the same time: when one fails or hangs, the other is still given.
  const offers = await Promise.allSettled([
    soon('The command line of Malachite', async (): Promise<Offered> => [await gate.commandLineTool(userId)]),
    soon('Malachite', (): Promise<Offered> => gate.tools(userId)),
  ]);
  signal?.throwIfAborted();
  const offered: (DiscoveredTool | undefined)[] = [];
  const notes: string[] = [];
  for (const offer of offers) {
    if (offer.status === 'fulfilled') {
      offered.push(...offer.value);
      continue;
    }
    const reason: unknown = offer.reason;
    notes.push(reason instanceof Refusal ? reason.message : 'Some of the tools of Malachite could not be loaded.');
  }
  const tools = [...offered, ...own].filter((tool) => tool !== undefined);
  if (!tools.length) return { abilities: 'unreachable', tools, notes };
  return { abilities: granted, tools, notes };
}
