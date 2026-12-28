import { LIMITS } from '../../config';
import { estimateTokens } from '../../context/tokens';
import { type Person, profileNotes } from '../../profiles/notes';
import type { Audience } from '../../profiles/visibility';
import type { StoredMessage } from '../../storage/messageStore';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import type { ChannelAccess } from './channels';
import type { ChatMessages } from './messages';
import { type Part, part, type ReadPart } from './part';

/**
 * Writes the names of the people a question mentions in place of their ids, which would tell the model nothing.
 *
 * @param invocation The question and the people it mentions.
 * @returns The question. Whoever is not known by name stays an id in it.
 */
export function withNames({ question, mentioned = [] }: Pick<Invocation, 'question' | 'mentioned'>): string {
  const names = new Map(mentioned.map(({ id, name }: Person): [string, string] => [id, name]));
  return question.replace(/<@!?(\d+)>/g, (mention: string, id: string): string => {
    const name = names.get(id);
    return name === undefined ? mention : `@${name}`;
  });
}

/** Those the question names by a mention, and then those who wrote the messages it is answered from. */
function peopleIn(question: string, { chain, recent, found }: ChatMessages): Person[] {
  const authors = [...chain.toReversed(), ...recent.toReversed(), ...found].map(
    ({ authorId, authorName }: StoredMessage): Person => ({ id: authorId, name: authorName }),
  );
  // A mention still written as one in the question is how the model knows that person.
  const named = [...question.matchAll(/<@!?(\d+)>/g)].map(([mention, id]: RegExpExecArray): Person => ({
    id,
    name: authors.find((person: Person): boolean => person.id === id)?.name ?? mention,
  }));
  return [...named, ...authors];
}

/**
 * Reads what is noted about the people an answer may be about: first the person asking and those whom the question
 * names, for whom no message has to be there yet, and then the others with the space that is left.
 *
 * @param dependencies What is noted about people, and whether it is used.
 * @param invocation The question.
 * @param access The channels, which decide what may be said to whom, once they are known.
 * @param chat The messages the question is answered from, once they are there.
 * @param read Reads a part that only helps.
 * @returns The notes, one line each; empty when there are none.
 */
export async function peopleNotes(
  { profiles, profilesOn }: Pick<ChatDependencies, 'profiles' | 'profilesOn'>,
  { guildId, channelId, asker, question, mentioned = [], private: alone }: Invocation,
  access: Promise<Part<ChannelAccess>>,
  chat: Promise<Part<ChatMessages>>,
  read: ReadPart,
): Promise<Part<string>> {
  if (!profilesOn) return part('');
  return read(
    'what is noted about people',
    async (): Promise<Part<string>> => {
      const { readable, open, channels } = (await access).value;
      const audience: Audience = { guildId, readable, open, channels, destination: alone ? undefined : channelId };
      const known: readonly Person[] = [{ id: asker.id, name: asker.name }, ...mentioned];
      const first = await profileNotes(profiles, known, audience, LIMITS.profileTokens);
      const others = peopleIn(question, (await chat).value).filter(
        ({ id }: Person): boolean => !known.some((person: Person): boolean => person.id === id),
      );
      const rest = await profileNotes(profiles, others, audience, LIMITS.profileTokens - estimateTokens(first));
      return part([first, rest].filter(Boolean).join('\n'));
    },
    part('', 'What is noted about people could not be read.'),
  );
}
