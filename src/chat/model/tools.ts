import type { UsingClient } from 'seyfert';
import { LIMITS } from '../../config';
import type { DiscoveredTool } from '../../malachite/client';
import { type MalachiteOffer, offerMalachite } from '../../malachite/offer';
import { Refusal } from '../../refusal';
import { selectSkills, type Skill } from '../../skills';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import type { ChatMessages } from './messages';
import { type Part, part, type ReadPart } from './part';

/**
 * Loads the tools of Malachite that the person asking may have used.
 *
 * @param client The bot's log.
 * @param dependencies The way to Malachite, and who may do what.
 * @param invocation The question.
 * @param read Reads a part that only helps.
 * @returns The tools, and what the model is told that it can do with them.
 */
export function malachiteTools(
  { logger }: Pick<UsingClient, 'logger'>,
  { gate, access }: Pick<ChatDependencies, 'gate' | 'access'>,
  { asker, quick, signal }: Invocation,
  read: ReadPart,
): Promise<Part<MalachiteOffer>> {
  // Only the words of a refusal are safe in the log: what caused it can hold a path or a token.
  const onError = (error: unknown): void =>
    logger.error('Could not load tools of Malachite:', error instanceof Refusal ? error.message : error);
  return read(
    'the tools of Malachite',
    async (): Promise<Part<MalachiteOffer>> => {
      const offer = await offerMalachite(gate, access, asker, { quick, signal, onError });
      return part(offer, ...offer.notes);
    },
    part({ abilities: 'unreachable', tools: [], notes: [] }),
  );
}

/**
 * Chooses the guides to the tools of Malachite that are given, for what is asked.
 *
 * @param dependencies The guides, and who the owner is.
 * @param invocation The question.
 * @param offer The tools, once they are there.
 * @param chat The messages, once they are there: what the question replies to says what it is about.
 * @param read Reads a part that only helps.
 * @returns The guides, one after another; empty when none is needed.
 */
export function toolGuides(
  dependencies: Pick<ChatDependencies, 'skills' | 'access'>,
  { asker, question }: Invocation,
  offer: Promise<Part<MalachiteOffer>>,
  chat: Promise<Part<ChatMessages>>,
  read: ReadPart,
): Promise<Part<string>> {
  return read(
    'the guides to the tools',
    async (): Promise<Part<string>> => {
      const { tools } = (await offer).value;
      const { chain } = (await chat).value;
      // Only text for the model, about the tools it is given: what may run is the gate's to say.
      const chosen = selectSkills(
        dependencies.skills,
        {
          level: dependencies.access.isOwner(asker.id) ? 'owner' : 'admin',
          tools: tools.map((tool: DiscoveredTool): string => tool.name),
          text: [question, chain.at(-1)?.content].filter(Boolean).join('\n'),
        },
        LIMITS.skillTokens,
      );
      return part(chosen.map((skill: Skill): string => skill.text).join('\n\n'));
    },
    part(''),
  );
}
