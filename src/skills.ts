import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { estimateTokens } from './context/tokens';

/**
 * Skills: short guides for the model on the tools it is given, kept as files. A skill is text in the prompt and
 * nothing else: what the model may run is decided by the gate to Malachite, whatever a skill says.
 */

/** A comma-separated list, as a line of a skill's header holds it. Quotes around an entry are left out. */
const listSchema = z.string().transform((line: string): string[] =>
  line
    .split(',')
    .map((entry: string): string => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean),
);

const headerSchema = z.strictObject({
  for: z.enum(['owner', 'admin']),
  tools: listSchema.pipe(z.array(z.string()).min(1)),
  keywords: listSchema.default([]),
});

/** Whose tools a skill is about. */
export type SkillLevel = z.infer<typeof headerSchema>['for'];

/** One skill file. */
export interface Skill {
  /** The file's name without `.md`. */
  name: string;
  /** Only they are given it. */
  level: SkillLevel;
  /** The tools it is about: without any of them on offer it says nothing. */
  tools: readonly string[];
  /** Words, or starts of words, whose presence in a request calls for it. None: every request does. */
  keywords: readonly string[];
  /** What the model reads. */
  text: string;
}

/** What one request asks of the skills. */
export interface SkillRequest {
  /** The level of who asks. */
  level: SkillLevel;
  /** The names of the tools the model is given for them. */
  tools: readonly string[];
  /** What was asked, with the message it replies to. */
  text: string;
}

const FILE = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/;

/**
 * Reads one skill file: a header of `key: value` lines between `---` lines, then the text.
 *
 * @param name The file's name without `.md`.
 * @param source What the file holds.
 * @returns The skill. Throws, naming it, when the header is missing or wrong.
 */
export function parseSkill(name: string, source: string): Skill {
  const [, header, text] = FILE.exec(source.replaceAll('\r\n', '\n')) ?? [];
  if (header === undefined || text === undefined) throw new Error(`The skill "${name}" has no header.`);
  const fields = Object.fromEntries(
    header.split('\n').map((line: string): [string, string] => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }),
  );
  const parsed = headerSchema.safeParse(fields);
  if (!parsed.success) throw new Error(`The header of the skill "${name}" is wrong: ${z.prettifyError(parsed.error)}`);
  const { for: level, tools, keywords } = parsed.data;
  return { name, level, tools, keywords, text: text.trim() };
}

/**
 * Reads every skill of a folder.
 *
 * @param folder The folder with the `.md` files.
 * @returns The skills, in the order of their names.
 */
export async function loadSkills(folder: string): Promise<Skill[]> {
  const files = (await readdir(folder)).filter((file: string): boolean => file.endsWith('.md')).sort();
  return Promise.all(
    files.map(async (file: string): Promise<Skill> =>
      parseSkill(basename(file, '.md'), await readFile(join(folder, file), 'utf8')),
    ),
  );
}

/** How many of a skill's keywords start a word of the text. */
function matches({ keywords }: Skill, text: string): number {
  return keywords.filter((keyword: string): boolean =>
    new RegExp(`(?<![\\p{L}\\p{N}])${RegExp.escape(keyword)}`, 'iu').test(text),
  ).length;
}

/**
 * Chooses what the model reads for one request: the skills of the asker's level about tools it has, first those
 * every request needs, then those the request's words call for, the best match first, as far as the budget goes.
 *
 * @param skills Every skill.
 * @param request Who asks what, with which tools.
 * @param tokenBudget The most estimated tokens the chosen texts may take together.
 * @returns The chosen skills.
 */
export function selectSkills(skills: readonly Skill[], request: SkillRequest, tokenBudget: number): Skill[] {
  const offered = new Set(request.tools);
  const wanted = skills
    .filter((skill: Skill): boolean => skill.level === request.level)
    .filter((skill: Skill): boolean => skill.tools.some((tool: string): boolean => offered.has(tool)))
    .map((skill: Skill): { skill: Skill; score: number } => ({
      skill,
      score: skill.keywords.length ? matches(skill, request.text) : Number.POSITIVE_INFINITY,
    }))
    .filter(({ score }: { score: number }): boolean => score > 0)
    .sort((a: { score: number }, b: { score: number }): number => (a.score === b.score ? 0 : b.score - a.score));

  let left = tokenBudget;
  return wanted.flatMap(({ skill }: { skill: Skill }): Skill[] => {
    const tokens = estimateTokens(skill.text);
    if (tokens > left) return [];
    left -= tokens;
    return [skill];
  });
}
