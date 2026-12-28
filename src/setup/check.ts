import { parseEnv } from 'node:util';
import type { Env } from '../env';
import { hasProgram } from '../hasProgram';
import { type ApplicationOwner, checkApplication, type OpenPoint, userIdSchema } from './discordApplication';
import { hasEnvFile, isOpenToOthers, readEnvFile } from './envFile';
import { BALANCE_TEXT, checkGatewayKey, checkModel, type ModelCheck } from './gatewayAccount';
import { acceptedTimeZone, gatewayKeyOf, readSettings, setting } from './settings';
import type { WebRequest } from '../webAnswer';

/** One point of the setup. */
export interface CheckedPoint {
  /** Whether it is as it should be. */
  ok: boolean;
  /** What the point is about, and how it stands or what to do. One line. */
  text: string;
}

/** What the check works with. */
export interface CheckOptions {
  /** The project folder, where `.env` is. */
  folder: string;
  /** The environment the setup runs in, which counts more than `.env`. */
  env: NodeJS.ProcessEnv;
  /** How Discord and the gateway are asked. */
  request: WebRequest;
}

const ok = (text: string): CheckedPoint => ({ ok: true, text });
const wrong = (text: string): CheckedPoint => ({ ok: false, text });

/** The application, and whether the owner is one of those it belongs to. */
async function discordPoints(env: NodeJS.ProcessEnv, request: WebRequest): Promise<CheckedPoint[]> {
  const token = setting(env, 'DISCORD_API_KEY');
  // That it is missing is said with the other settings.
  const check = token === undefined ? undefined : await checkApplication(token, request);
  if (check === undefined) return ownerPoints(env, []);
  if (check.kind === 'rejected') {
    const text = 'Discord token: Discord rejects it. Get a new one under "Bot", "Reset Token", and run `npm run setup`.';
    return [wrong(text), ...ownerPoints(env, [])];
  }
  if (check.kind === 'unchecked') {
    return [wrong(`Discord token: ${check.reason} Run this again later.`), ...ownerPoints(env, [])];
  }
  const { name, openPoints, owners } = check.application;
  return [
    ok(`Discord token: it belongs to the application "${name}".`),
    ...(openPoints.length
      ? openPoints.map(({ problem, fix }: OpenPoint): CheckedPoint => wrong(`Discord application: ${problem} ${fix}`))
      : [ok('Discord application: it is private, gets its commands and may read messages.')]),
    ...ownerPoints(env, owners),
  ];
}

function ownerPoints(env: NodeJS.ProcessEnv, owners: readonly ApplicationOwner[]): CheckedPoint[] {
  const id = setting(env, 'DISCORD_OWNER_ID');
  if (id === undefined) {
    return [wrong('Owner: DISCORD_OWNER_ID is not set, so nobody can be allowed to use the bot. Run `npm run setup`.')];
  }
  // That it is no user id is said with the other settings.
  if (!userIdSchema.safeParse(id).success) return [];
  const owner = owners.find((candidate: ApplicationOwner): boolean => candidate.id === id);
  if (owner) return [ok(`Owner: ${owner.name}.`)];
  if (!owners.length) return [ok(`Owner: the user id ${id}.`)];
  return [
    ok(`Owner: the user id ${id}. The application belongs to somebody else, and only they can add the bot to a server.`),
  ];
}

async function gatewayPoints(env: NodeJS.ProcessEnv, request: WebRequest): Promise<CheckedPoint[]> {
  const key = gatewayKeyOf(env);
  if (key === undefined) return [];
  const check = await checkGatewayKey(key, request);
  if (check.kind === 'rejected') {
    return [wrong('Gateway key: the gateway rejects it. Make a new one under "API Keys" and run `npm run setup`.')];
  }
  if (check.kind === 'unchecked') return [wrong(`Gateway key: ${check.reason} Run this again later.`)];
  const text = `Gateway key: ${BALANCE_TEXT[check.balance]}`;
  return [check.balance === 'empty' ? wrong(text) : ok(text)];
}

function timeZonePoints(env: NodeJS.ProcessEnv): CheckedPoint[] {
  const set = setting(env, 'TIME_ZONE');
  const used = acceptedTimeZone(set);
  // One that does not exist is said with the other settings.
  if (used === undefined) return [];
  const source = set === undefined ? ', the one of this machine, because TIME_ZONE is not set' : '';
  return [ok(`Time zone: ${used}${source}.`)];
}

function malachitePoints(env: NodeJS.ProcessEnv): CheckedPoint[] {
  const program = setting(env, 'MALACHITE_MLC_PATH');
  if (setting(env, 'MALACHITE_MCP_URL') !== undefined) {
    return [ok('Malachite: a server at a URL is set. `npm run malachite:check` tries it.')];
  }
  if (program === undefined && setting(env, 'MALACHITE_AGENT_ID') === undefined) {
    return [ok('Malachite: no agent is set. That is fine, it is optional.')];
  }
  if (hasProgram(program ?? 'mlc', env)) {
    return [ok('Malachite: its program `mlc` is there. `npm run malachite:check` tries the agent.')];
  }
  return [
    wrong(
      program === undefined
        ? 'Malachite: I did not find `mlc` on the PATH. Set MALACHITE_MLC_PATH in .env to what `command -v mlc` prints.'
        : 'Malachite: there is no program where MALACHITE_MLC_PATH says. Set it to what `command -v mlc` prints.',
    ),
  ];
}

/** The models that are set, each once, with the settings that name it. */
function modelsOf({ model, transcribeModelId }: Env): Map<string, string[]> {
  const models = new Map<string, string[]>();
  const add = (name: string, id: string | undefined): void => {
    const names = id === undefined ? undefined : (models.get(id) ?? []);
    if (id !== undefined && names && !names.includes(name)) models.set(id, [...names, name]);
  };
  add('MODEL_ID', model.id);
  if (model.deepId !== model.id) add('DEEP_MODEL_ID', model.deepId);
  for (const id of model.fallbacks) add('MODEL_FALLBACKS', id);
  add('TRANSCRIBE_MODEL_ID', transcribeModelId);
  return models;
}

async function modelPoint(id: string, names: string, { dataPolicy }: Env, request: WebRequest): Promise<CheckedPoint> {
  // What does not look like a model may be a key in the wrong line: it is neither shown nor sent.
  if (!/^[\w.-]+(?:\/[\w.:@-]+)+$/.test(id)) {
    return wrong(`Model: ${names} is no model id. https://vercel.com/ai-gateway/models has them all.`);
  }
  const model = `Model ${id} (${names})`;
  const check: ModelCheck = await checkModel(id, dataPolicy, request);
  switch (check.kind) {
    case 'usable':
      return ok(`${model}: it exists, and a provider of it keeps to DATA_POLICY=${dataPolicy}.`);
    case 'missing':
      return wrong(`${model}: the gateway has no such model. https://vercel.com/ai-gateway/models has them all.`);
    case 'policy':
      return wrong(
        `${model}: none of its providers keeps to DATA_POLICY=${dataPolicy}. Choose another model or another policy in .env.`,
      );
    case 'unchecked':
      return wrong(`${model}: ${check.reason} Run this again later.`);
  }
}

/**
 * Goes through all points of a setup without asking or changing anything.
 *
 * @param options What it works with.
 * @returns The points, in the order in which the wizard asks about them. No line holds a key or a part of one. Rejects
 * with a refusal when `.env` cannot be read.
 */
export async function checkSetup({ folder, env, request }: CheckOptions): Promise<CheckedPoint[]> {
  const exists = hasEnvFile(folder);
  if (!exists && setting(env, 'DISCORD_API_KEY') === undefined) {
    return [wrong('.env: there is none yet. Run `npm run setup` to make it.')];
  }
  const file = exists ? readEnvFile(folder) : undefined;
  // The way Node puts them together when the bot starts.
  const settings: NodeJS.ProcessEnv = { ...(file ? parseEnv(file.text) : {}), ...env };
  const filePoint =
    file === undefined
      ? ok('.env: there is none; the settings come from the environment.')
      : isOpenToOthers(file.path)
        ? wrong('.env: others on this machine can read your keys. Run `chmod 600 .env`.')
        : ok('.env: only your user on this machine can read it.');
  const read = readSettings(settings);
  const settingPoints = read.env
    ? [ok('Settings: the bot can read all of them.')]
    : read.problems.map((problem: string): CheckedPoint => wrong(`Settings: ${problem}`));
  const known = read.env;
  const modelPoints = known
    ? [...modelsOf(known)].map(([id, names]: [string, string[]]): Promise<CheckedPoint> =>
        modelPoint(id, names.join(', '), known, request),
      )
    : [wrong('Models: I look them up once the bot can read the settings.')];
  const [discord, gateway, models] = await Promise.all([
    discordPoints(settings, request),
    gatewayPoints(settings, request),
    Promise.all(modelPoints),
  ]);
  return [
    filePoint,
    ...settingPoints,
    ...discord,
    ...gateway,
    ...timeZonePoints(settings),
    ...malachitePoints(settings),
    ...models,
  ];
}
