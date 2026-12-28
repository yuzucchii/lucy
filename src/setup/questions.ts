import { hasProgram } from '../hasProgram';
import {
  type ApplicationCheck,
  type ApplicationOwner,
  checkApplication,
  type DiscordApplication,
  openPointLines,
  userIdSchema,
} from './discordApplication';
import { BALANCE_TEXT, checkGatewayKey, type KeyCheck } from './gatewayAccount';
import { acceptedTimeZone, gatewayKeyOf, setting } from './settings';
import { confirm, type Terminal } from './terminal';
import type { WebRequest } from '../webAnswer';

/** What the questions work with. */
export interface Interview {
  /** Where they are asked. */
  terminal: Terminal;
  /** The settings that are there already. */
  current: NodeJS.ProcessEnv;
  /** The environment of the setup itself, for its `PATH`. */
  env: NodeJS.ProcessEnv;
  /** How Discord and the gateway are asked. */
  request: WebRequest;
  /** The answers so far, by the names of their settings. */
  answers: Map<string, string>;
}

/** The answer about a key that is not accepted. */
type Rejected = { kind: 'rejected' };

/** A key that is asked for. */
interface KeyQuestion<Check> {
  /** The key that is set already. */
  current: string | undefined;
  /** What it is called in a sentence. */
  label: string;
  /** Where to get one. */
  where: readonly string[];
  /** What to say when it is not accepted. */
  rejected: string;
  /** Finds out whether it is accepted. */
  check: (key: string) => Promise<Check | Rejected>;
}

/** A key that was not rejected, and what is known about it. */
interface AcceptedKey<Check> {
  /** The key. */
  key: string;
  /** What came of the check. */
  result: Check;
}

/** Asks for a key until one is accepted or cannot be checked. One that is set is replaced only after a no. */
async function askKey<Check extends { kind: string }>(
  terminal: Terminal,
  { current, label, where, rejected, check }: KeyQuestion<Check>,
): Promise<AcceptedKey<Check>> {
  const isAccepted = (result: Check | Rejected): result is Check => result.kind !== 'rejected';
  const keep = current !== undefined && (await confirm(terminal, `A ${label} is set already. Keep it?`, true));
  let kept = keep ? current : undefined;
  if (kept === undefined) terminal.say(...where);
  for (;;) {
    const key = kept ?? (await terminal.askHidden(`Paste the ${label} (nothing will show): `));
    if (key === '') {
      terminal.say('Nothing arrived. Paste it and press Enter.');
      continue;
    }
    const result = await check(key);
    if (isAccepted(result)) return { key, result };
    terminal.say(rejected);
    if (kept !== undefined) terminal.say(...where);
    kept = undefined;
  }
}

/**
 * Lets the person put the application right and looks again as often as they want. Gives nothing back when Discord no
 * longer accepts the token, which happens when it was reset on the way.
 */
async function settleOpenPoints(
  { terminal, request }: Interview,
  token: string,
  found: DiscordApplication,
): Promise<DiscordApplication | undefined> {
  let application = found;
  let heading = 'Before the bot can start, this has to change:';
  while (application.openPoints.length) {
    terminal.say(heading, ...openPointLines(application));
    const again = await confirm(terminal, 'Change it, then press Enter and I look again. Or n to go on without.', true);
    if (!again) return application;
    const now = await checkApplication(token, request, terminal.stopped);
    if (now.kind === 'rejected') return undefined;
    if (now.kind === 'found') application = now.application;
    heading = now.kind === 'found' ? 'This is still open:' : `${now.reason} When I last looked, this was open:`;
  }
  terminal.say('The application is set up the way the bot needs it.');
  return application;
}

/**
 * Asks for the bot's token and has the application put right.
 *
 * @param interview What the questions work with.
 * @returns The application, or undefined when Discord could not be asked.
 */
export async function askToken(interview: Interview): Promise<DiscordApplication | undefined> {
  const { terminal, request, answers } = interview;
  const set = setting(interview.current, 'DISCORD_API_KEY');
  terminal.say('', '1. Discord');
  for (let current = set; ; current = undefined) {
    const { key, result } = await askKey<Exclude<ApplicationCheck, Rejected>>(terminal, {
      current,
      label: 'bot token',
      where: [
        'Open https://discord.com/developers/applications and choose your application, or make one with "New Application".',
        'Then open "Bot", press "Reset Token" and copy the token.',
      ],
      rejected: 'Discord does not accept this token. Under "Bot", "Reset Token" gives you a new one; copy all of it.',
      check: (token: string): Promise<ApplicationCheck> => checkApplication(token, request, terminal.stopped),
    });
    const application = result.kind === 'found' ? result.application : undefined;
    if (application) terminal.say(`The token belongs to the application "${application.name}".`);
    const settled = application && (await settleOpenPoints(interview, key, application));
    if (application && !settled) {
      terminal.say('Discord no longer accepts this token, so it was probably reset.');
      continue;
    }
    if (key !== set) answers.set('DISCORD_API_KEY', key);
    if (result.kind === 'unchecked') {
      terminal.say(`${result.reason} So the token and the application are not checked. We can go on.`);
    }
    return settled;
  }
}

/** Lets a member of a team, or the application's owner, pick themselves instead of typing an id. */
async function askUserId(terminal: Terminal, owners: readonly ApplicationOwner[]): Promise<string> {
  const [first, ...others] = owners;
  if (first && !others.length && (await confirm(terminal, `Is that you: ${first.name}?`, true))) return first.id;
  if (others.length) {
    terminal.say('The application belongs to a team:');
    owners.forEach(({ name }: ApplicationOwner, index: number): void => terminal.say(`  ${index + 1}. ${name}`));
  }
  terminal.say(
    'For a user id: in Discord, turn on Developer Mode under Settings > Advanced, right-click your name, "Copy User ID".',
  );
  const question = others.length ? `Your number (1 to ${owners.length}) or your user id: ` : 'Your user id: ';
  for (;;) {
    const answer = await terminal.ask(question);
    const chosen = others.length && /^\d{1,3}$/.test(answer) ? owners[Number(answer) - 1]?.id : undefined;
    const id = userIdSchema.safeParse(chosen ?? answer);
    if (id.success) return id.data;
    terminal.say('That is no user id: it has 17 to 20 digits and nothing else.');
  }
}

/**
 * Asks who the bot's owner is.
 *
 * @param interview What the questions work with.
 * @param application The bot's application, when it is known.
 * @returns Once it is answered.
 */
export async function askOwner(
  { terminal, current, answers }: Interview,
  application: DiscordApplication | undefined,
): Promise<void> {
  terminal.say('', '2. The owner', 'One person decides who may use the bot, and may do everything with it.');
  const owners = application?.owners ?? [];
  const set = setting(current, 'DISCORD_OWNER_ID');
  if (set !== undefined && userIdSchema.safeParse(set).success) {
    const name = owners.find((owner: ApplicationOwner): boolean => owner.id === set)?.name ?? `the user id ${set}`;
    if (await confirm(terminal, `The owner is ${name}. Keep that?`, true)) return;
  } else if (set !== undefined) {
    terminal.say('What is set as the owner now is no user id, so it has to be replaced.');
  }
  answers.set('DISCORD_OWNER_ID', await askUserId(terminal, owners));
}

/**
 * Asks for the key of the AI Gateway.
 *
 * @param interview What the questions work with.
 * @returns Once it is answered.
 */
export async function askGatewayKey({ terminal, current, request, answers }: Interview): Promise<void> {
  terminal.say('', '3. The AI Gateway, which runs the model');
  const set = gatewayKeyOf(current);
  const { key, result } = await askKey<Exclude<KeyCheck, Rejected>>(terminal, {
    current: set,
    label: 'gateway key',
    where: [
      'Sign in at https://vercel.com, open "AI Gateway" and then "API Keys", make a key and copy it.',
      'Vercel shows it only once.',
    ],
    rejected: 'The gateway does not accept this key. Make a new one under "API Keys" and copy all of it.',
    check: (candidate: string): Promise<KeyCheck> => checkGatewayKey(candidate, request, terminal.stopped),
  });
  // A key that is kept may stand under its other name, where it stays.
  if (key !== set) answers.set('AI_GATEWAY_API_KEY', key);
  terminal.say(
    result.kind === 'found' ? BALANCE_TEXT[result.balance] : `${result.reason} So the key is not checked. We can go on.`,
  );
}

/**
 * Asks for the time zone.
 *
 * @param interview What the questions work with.
 * @returns Once it is answered.
 */
export async function askTimeZone({ terminal, current, answers }: Interview): Promise<void> {
  terminal.say('', '4. The time zone, for reminders and everything else with a time');
  const set = setting(current, 'TIME_ZONE');
  const usable = set !== undefined && acceptedTimeZone(set) !== undefined;
  if (set !== undefined && !usable) {
    terminal.say('The time zone that is set now does not exist, so it has to be replaced.');
  }
  const proposed = (usable ? set : acceptedTimeZone()) ?? 'UTC';
  const now = usable ? ', which is set now' : '';
  const question = `Press Enter for ${proposed}${now}, or type another, such as Europe/Berlin: `;
  for (;;) {
    const answer = (await terminal.ask(question)) || proposed;
    if (acceptedTimeZone(answer) !== undefined) {
      if (answer !== set) answers.set('TIME_ZONE', answer);
      return;
    }
    terminal.say('I do not know that time zone. They are named after a continent and a city.');
  }
}

/** Asks who writes the answers to the owner. */
async function askReplyMode({ terminal, current, answers }: Interview): Promise<void> {
  const set = setting(current, 'REPLY_MODE')?.toLowerCase();
  const usual = set === 'agent' ? 'agent' : 'gateway';
  terminal.say(
    'Who shall answer you? With "gateway" it is the same model as for everybody else.',
    'With "agent" it is this Malachite agent, which can work on this machine; everybody else still gets the model.',
    'The risk: whoever gets into your Discord account can then approve commands on this machine.',
  );
  for (;;) {
    const answer = (await terminal.ask(`gateway or agent? Press Enter for ${usual}: `)).toLowerCase() || usual;
    if (answer === 'gateway' || answer === 'agent') {
      if (answer !== set) answers.set('REPLY_MODE', answer);
      return;
    }
    terminal.say('Please type gateway or agent.');
  }
}

/**
 * Asks about Malachite, when it is on this machine.
 *
 * @param interview What the questions work with.
 * @returns Once it is answered.
 */
export async function askMalachite(interview: Interview): Promise<void> {
  const { terminal, current, env, answers } = interview;
  terminal.say('', '5. Malachite, which is optional');
  if (setting(current, 'MALACHITE_MCP_URL') !== undefined) {
    terminal.say('A Malachite server at a URL is set, so I leave these settings as they are.');
    return;
  }
  if (!hasProgram(setting(current, 'MALACHITE_MLC_PATH') ?? 'mlc', env)) {
    terminal.say('I did not find its program `mlc` on this machine, so there is nothing to set.');
    return;
  }
  terminal.say('It is on this machine. The bot can act as one of its agents; `mlc agent ls` shows their ids.');
  const set = setting(current, 'MALACHITE_AGENT_ID');
  const usual = set === undefined ? 'to go without' : 'to keep the one that is set';
  for (;;) {
    const answer = await terminal.ask(`The agent's id (ag_...), or press Enter ${usual}: `);
    if (answer === '' && set === undefined) return;
    if (answer === '' || /^ag_\w+$/.test(answer)) {
      if (answer !== '' && answer !== set) answers.set('MALACHITE_AGENT_ID', answer);
      break;
    }
    terminal.say('That is no id of an agent: it begins with ag_ and has only letters and digits after that.');
  }
  await askReplyMode(interview);
}
