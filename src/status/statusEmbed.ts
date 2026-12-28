import { Embed } from 'seyfert';
import { timestamp } from '../discord/accessTexts';
import type { NeededPermission } from '../discord/invite';
import type { DataPolicy } from '../llm/gateway';
import type { TimingSummary } from '../timings';
import type { HereState } from './here';
import type { Kept } from './kept';
import type { MalachiteState } from './malachiteState';
import type { ModelFacts } from './modelFacts';
import type { Part } from './part';
import type { RoomState, ServerState } from './serverState';
import type { StatusReport, TodayState } from './statusCheck';
import { toDo } from './toDo';

/** The colours of the embed: for when nothing is to be done, and for when something is. */
export const STATUS_COLOURS = { good: 0x57f287, toDo: 0xffa726 } as const;

const UNREAD = 'could not be read';
/** The most channels of agents that are named, and the most models that stand in for the first. */
const NAMED = 5;
/** The most characters of the name of a model. The host may set any. */
const MODEL_CHARS = 80;

/** What the providers may do with what they are sent, in words. */
const POLICY_TEXTS: Readonly<Record<DataPolicy, string>> = {
  'no-training': 'The providers of the models must promise not to train on what I send. They may keep it for a while.',
  'no-retention': 'The providers of the models must promise to keep nothing of what I send, and not to train on it.',
  any: 'The providers of the models may keep what I send and train on it.',
};

const megabytes = new Intl.NumberFormat('en-US', { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });

function amount(count: number, one: string, many: string = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** The first of some things, and how many more there are. */
function firstOf(things: readonly string[]): string {
  const more = things.length - NAMED;
  return `${things.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function modelName(id: string): string {
  return `\`${id.length > MODEL_CHARS ? `${id.slice(0, MODEL_CHARS)}…` : id}\``;
}

function timingLine({ count, medianFirstTextMs, medianTotalMs, slowestTotalMs }: TimingSummary): string {
  if (medianTotalMs === undefined || slowestTotalMs === undefined) return 'Nothing has been asked since I started.';
  const begins = medianFirstTextMs === undefined ? '' : `begins after ${seconds(medianFirstTextMs)} and `;
  const latest = count === 1 ? 'The only one so far' : `The slowest of the latest ${count}`;
  return `A typical answer ${begins}is done after ${seconds(medianTotalMs)}. ${latest} took ${seconds(slowestTotalMs)}.`;
}

function answerLines({ switches, models, timings }: StatusReport): string[] {
  const who = switches.agentReplies
    ? 'My Malachite agent answers you, the model everyone else.'
    : 'The model answers you and everyone else who may ask.';
  return [who, ...(models ? [modelLine(models)] : []), timingLine(timings)];
}

function modelLine({ model, fallbacks }: ModelFacts): string {
  const standIn = fallbacks.length ? `when it fails ${firstOf(fallbacks.map(modelName))}` : 'none stands in for it';
  return `Model: ${modelName(model)}, ${standIn}`;
}

function todayLine({ questions, people, tokens }: TodayState): string {
  if (!questions && !tokens) return 'Nobody has asked anything yet.';
  return `${amount(questions, 'question')} from ${amount(people, 'person', 'people')}, ${amount(tokens, 'token')}`;
}

function switchLines({ switches, models }: StatusReport): string[] {
  const { webSearch, voice, profiles } = switches;
  const onOrOff = (isOn: boolean): string => (isOn ? 'on' : 'off');
  const listener = voice && models?.transcribeModel ? `, heard by ${modelName(models.transcribeModel)}` : '';
  return [
    `Web search: ${onOrOff(webSearch)}`,
    `Voice messages: ${onOrOff(voice)}${listener}`,
    `Notes about people: ${onOrOff(profiles)}`,
    ...(models ? [POLICY_TEXTS[models.dataPolicy]] : []),
  ];
}

function malachiteLines({ commandLine, tools }: MalachiteState): string[] {
  const said = ({ kind }: Part<true>): string =>
    ({ read: 'answers', late: `${UNREAD}, no answer in time`, failed: `${UNREAD}, it failed` })[kind];
  return [
    ...(commandLine ? [`Command line: ${said(commandLine)}`] : []),
    ...(tools ? [`Tools: ${said(tools)}`] : []),
  ];
}

function keptLines({ messages, channels, notes, reminders, bytes }: Kept): string[] {
  return [
    `${amount(messages, 'message')} from ${amount(channels, 'channel')}`,
    `${amount(notes, 'note')} about servers, ${amount(reminders, 'open reminder')}`,
    `Database: ${megabytes.format(bytes / 1_000_000)}`,
  ];
}

function hereLine({ canRead, canWrite }: HereState): string {
  if (canRead && canWrite) return 'This channel: I can read and write here';
  if (canRead) return 'This channel: I can read here, but not write';
  return canWrite ? 'This channel: I can write here, but not read' : 'This channel: I can neither read nor write here';
}

function roomLines({ lucy, agents }: ServerState): string[] {
  const wrong = agents.filter(({ isRight }: RoomState): boolean => !isRight);
  const link = ({ channelId }: RoomState): string => `<#${channelId}>`;
  const lucyLine = lucy
    ? `${link(lucy)}: ${lucy.isRight ? 'the right people see it' : 'who sees it is not right'}`
    : 'No channel where I answer without a mention. /init makes one.';
  if (!agents.length) return [lucyLine];
  const agentsLine = wrong.length
    ? `Agent channels: who sees ${firstOf(wrong.map(link))} is not right`
    : 'Agent channels: the right people see them';
  return [lucyLine, agentsLine];
}

function serverLines({ server, here }: StatusReport): string[] {
  if (server.kind !== 'read') return [`Permissions and private channels: ${UNREAD}`, hereLine(here)];
  const hasAll = server.value.missing.length === 0;
  return [...(hasAll ? ['Permissions: I have all I need'] : []), hereLine(here), ...roomLines(server.value)];
}

function lackedLines({ server }: StatusReport): string[] {
  const missing = server.kind === 'read' ? server.value.missing : [];
  return missing.map(({ name, purpose }: NeededPermission): string => `- **${name}**: ${purpose}`);
}

/** The lines of a part, or that it could not be read. */
function linesOf<T>(part: Part<T>, lines: (value: T) => string[]): string[] {
  return part.kind === 'read' ? lines(part.value) : [UNREAD];
}

/**
 * Shows the owner how the bot stands: at the top whether anything is to be done and what, then the parts.
 *
 * @param name What the bot is called.
 * @param report How it stands.
 * @returns The embed, green when nothing is to be done.
 */
export function statusEmbed(name: string, report: StatusReport): Embed {
  const { version, startedAt, today, malachite, kept } = report;
  const tasks = toDo(report);
  const head = tasks.length
    ? ['⚠️ **To do**', ...tasks.map((task: string): string => `- ${task}`)]
    : ['✅ Everything is all right.'];
  const running = `Running since ${timestamp(startedAt, 'R')}${version.kind === 'read' ? '' : `. Version: ${UNREAD}`}`;
  const embed = new Embed()
    .setTitle(version.kind === 'read' ? `${name} ${version.value}` : name)
    .setColor(tasks.length ? STATUS_COLOURS.toDo : STATUS_COLOURS.good)
    .setDescription([...head, '', running].join('\n'))
    .addFields(
      { name: 'Answers', value: answerLines(report).join('\n') },
      { name: 'Today', value: linesOf(today, (value: TodayState): string[] => [todayLine(value)]).join('\n') },
      { name: 'Switched on', value: switchLines(report).join('\n') },
    );
  if (malachite) embed.addFields({ name: 'Malachite', value: malachiteLines(malachite).join('\n') });
  embed.addFields(
    { name: 'What I keep', value: linesOf(kept, keptLines).join('\n') },
    { name: 'This server', value: serverLines(report).join('\n') },
  );
  // A part of its own: with everything else about the server it can be more than Discord takes in one.
  const lacked = lackedLines(report);
  if (lacked.length) embed.addFields({ name: 'Permissions I lack, and what for', value: lacked.join('\n') });
  return embed;
}
