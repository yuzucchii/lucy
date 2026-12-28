import type { ContextInput } from './input';

/** What decides which rules about tools the model reads. */
export type ToolRights = Pick<ContextInput, 'ownTools' | 'webAvailable'>;

/** The bot's own tools for the web. */
const WEB_TOOLS: ReadonlySet<string> = new Set(['search_web', 'read_page']);

/** What holds however something is looked up on the web. */
const WEB_RULE =
  'From the web, give the links you used. Never put private details of people or messages into a search.';

/**
 * When to use each of the bot's own tools. How a tool is called stands in its definition, which the model reads too.
 * The model reads the rules in this order, whatever the order of the offer.
 */
const TOOL_RULES: readonly (readonly [tool: string, rule: string])[] = [
  ['think_it_through', 'first, when the question is hard: maths, code, a plan, weighing options.'],
  [
    'search_messages',
    "when the answer should be in the server's history and is not among the messages you have. Try other words, a person, a channel or a time before you say that you did not find it.",
  ],
  ['read_messages', 'for what was said around a message.'],
  ['search_web', 'for anything current or that you are not certain of.'],
  ['read_page', 'before you say what is on a page.'],
  ['set_reminder', 'when they want to be reminded. Promise no reminder without it.'],
  ['list_reminders', 'before you say what is set.'],
  ['cancel_reminder', 'only for the one they mean.'],
  ['set_time_zone', 'when they say where they live or that your times are off.'],
];

/**
 * Says when to use the tools of the bot itself.
 *
 * @param rights The tools the model is given for this person, and whether it may look things up on the web.
 * @returns One rule per tool, and one for the web; none about a tool that is not there.
 */
export function toolRules({ ownTools = [], webAvailable }: ToolRights): string[] {
  const offered = new Set(ownTools);
  const web = webAvailable ?? ownTools.some((tool: string): boolean => WEB_TOOLS.has(tool));
  const rules = TOOL_RULES.filter(
    ([tool]: readonly [string, string]): boolean => offered.has(tool) && (web || !WEB_TOOLS.has(tool)),
  ).map(([tool, rule]: readonly [string, string]): string => `\`${tool}\`: ${rule}`);
  return web ? [...rules, WEB_RULE] : rules;
}
