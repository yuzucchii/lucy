// Stands in for `mlc` and the agent behind it. Started as `fake-reply-mlc.mts <folder> <arguments of mlc...>`, it keeps
// the agent's room in <folder>/state.json and what it waits to be allowed in <folder>/requests.json, logs every run to
// <folder>/log.jsonl, and does for `send --wait`, `agent on`, `agent stop`, `tail --json` and `perm` what the real
// program was read to do: ids without prefix in the JSON, a text part left empty where the agent thought, exit 3 for an
// agent that is off and 124 when the wait runs out, a wait that goes on while a request is pending, and no answer to a
// request that is not pending any more. That `send --wait` ends when the agent is stopped, and that the room then has what the agent
// had written, is assumed: `stop` says how the stand-in does it. <folder>/stop.json says whether somebody stopped it.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const stateSchema = z.object({
  answer: z.string(),
  ending: z.enum(['done', 'silent', 'failed', 'timeout', 'broken', 'held', 'working']),
  /** How many messages it still takes until it is stopped, or until its requests are answered. */
  times: z.number(),
  on: z.boolean(),
  /** What it had written when it was stopped. */
  written: z.string(),
  stop: z.enum(['ends', 'fails', 'unnoticed', 'refused', 'late']),
  /** Whether the room can be read. */
  door: z.enum(['open', 'slow', 'broken']),
  slowToTurnOn: z.boolean(),
  /** What `send --wait --json` prints while the agent works, one per line. */
  events: z.array(z.json()),
  room: z.array(z.json()),
});

const requestsSchema = z.array(z.looseObject({ id: z.string(), resolution: z.looseObject({ state: z.string() }) }));
type Request = z.infer<typeof requestsSchema>[number];

const [folder = '', ...args] = process.argv.slice(2);
const statePath = join(folder, 'state.json');
const requestsPath = join(folder, 'requests.json');
const stopPath = join(folder, 'stop.json');
const state = stateSchema.parse(JSON.parse(readFileSync(statePath, 'utf8')));
const input = args[0] === 'send' ? readFileSync(0, 'utf8') : '';
// Before anybody can know of this run: a stop that comes once it is known holds.
if (args[0] === 'send') put(stopPath, false);
appendFileSync(join(folder, 'log.jsonl'), `${JSON.stringify({ args, input, env: Object.keys(process.env), pid: process.pid })}\n`);

const requests = (): Request[] => requestsSchema.parse(JSON.parse(readFileSync(requestsPath, 'utf8')));
const isPending = (request: Request): boolean => request.resolution.state === 'pending';

const isStopped = (): boolean => z.boolean().parse(JSON.parse(readFileSync(stopPath, 'utf8')));

/** Waits until `over` holds, or gives up when a test never sees to it. */
function until(over: () => boolean): Promise<boolean> {
  const deadline = Date.now() + 60_000;
  return new Promise((done: (over: boolean) => void): void => {
    const timer = setInterval((): void => {
      const isOver = over();
      if (!isOver && Date.now() < deadline) return;
      clearInterval(timer);
      done(isOver);
    }, 20);
  });
}

/** Puts a file in place whole, for a run that reads it meanwhile. */
function put(path: string, content: unknown): void {
  writeFileSync(`${path}.new`, JSON.stringify(content));
  renameSync(`${path}.new`, path);
}

/** Whether the run that waits for the reply goes on. */
function isWaited(): boolean {
  const runs = readFileSync(join(folder, 'log.jsonl'), 'utf8').split('\n').filter(Boolean);
  const sent = runs
    .map((line: string) => z.object({ args: z.array(z.string()), pid: z.number() }).parse(JSON.parse(line)))
    .findLast((run): boolean => run.args[0] === 'send');
  try {
    return sent !== undefined && process.kill(sent.pid, 0);
  } catch {
    return false;
  }
}

/**
 * Works until it is stopped or `done` holds. The room has the message meanwhile, still being written. After the last of
 * these messages the next is answered at once.
 */
async function work(done: () => boolean): Promise<'stopped' | 'done' | 'out of time'> {
  const before = [...state.room];
  if (state.written) said(itself, [text(state.written)], 'streaming');
  state.times -= 1;
  if (state.times < 1) state.ending = 'done';
  put(statePath, state);
  const isNoticed = (): boolean => state.stop !== 'unnoticed' && state.stop !== 'late' && isStopped();
  const isOver = await until((): boolean => done() || (state.stop === 'late' && isStopped()) || isNoticed());
  state.room = before;
  if (!isOver) return 'out of time';
  if (!isNoticed()) return 'done';
  if (state.written) said(itself, [text(state.written)], state.stop === 'fails' ? 'failed' : 'cancelled');
  return 'stopped';
}

function wasStopped(): void {
  if (state.stop !== 'fails') return;
  console.error('error: the turn was cancelled');
  process.exitCode = 1;
}

/** Adds a message to the room. Ids sort in the order messages are begun. */
function said(author: z.core.util.JSONType, parts: z.core.util.JSONType[], status = 'complete'): void {
  const id = String(state.room.length + 1).padStart(26, '0');
  state.room.push({ id, author, parts, status: { state: status } });
}
const text = (words: string): z.core.util.JSONType => ({ type: 'text', text: words });
const itself = { type: 'agent', id: '01AAAAAAAAAAAAAAAAAAAAAAAA' };

/** Does what is left of the turn, once nothing stands in its way. */
function finish(): void {
  said({ type: 'agent', id: '01BBBBBBBBBBBBBBBBBBBBBBBB' }, [text('Something another agent said meanwhile.')]);
  const work = { type: 'tool_call', call_id: '1', name: 'bash', input: { command: 'cargo test' } };
  const answer = state.ending === 'silent' ? [work] : [text(''), work, text(state.answer)];
  said(itself, answer, state.ending === 'failed' ? 'failed' : 'complete');
}

function runOut(): void {
  console.error('error: stopped waiting for the reply: --for ran out');
  process.exitCode = 124;
}

const command = args.slice(0, 2).join(' ');
if (args[0] === 'send') {
  said({ type: 'human' }, [text(input.trimEnd())]);
  if (!state.on) {
    console.log('not delivered, only kept in #lucy');
    console.error('lucy is offline and did not get this message.');
    process.exitCode = 3;
  } else {
    for (const event of state.events) console.log(JSON.stringify(event));
    if (state.ending === 'timeout') {
      runOut();
    } else if (state.ending === 'broken') {
      console.error('error: cannot connect to /Users/somebody/Library/mlcd.sock');
      process.exitCode = 1;
    } else if (state.ending !== 'held' && state.ending !== 'working') {
      finish();
    } else {
      const isHeld = state.ending === 'held';
      const end = await work((): boolean => isHeld && !requests().some(isPending));
      if (end === 'out of time') {
        runOut();
      } else if (end === 'stopped') {
        wasStopped();
      } else {
        for (const request of requests()) console.log(JSON.stringify({ event: 'permission_resolved', data: request }));
        finish();
      }
    }
  }
  put(statePath, state);
} else if (command === 'agent stop') {
  if (state.stop === 'refused') {
    console.error('error: cannot connect to /Users/somebody/Library/mlcd.sock');
    process.exitCode = 1;
  } else if (state.stop === 'late') {
    // The agent has its answer before the stop gets to it.
    put(stopPath, true);
    await until((): boolean => !isWaited());
    console.error('error: lucy is not working on anything');
    process.exitCode = 1;
  } else {
    put(stopPath, true);
    console.log('stopped lucy');
  }
} else if (command === 'agent on') {
  if (state.slowToTurnOn) await until(isStopped);
  state.on = true;
  console.log('lucy is on');
  put(statePath, state);
} else if (args[0] === 'tail') {
  if (state.door === 'slow') await until((): boolean => false);
  if (state.door === 'broken') {
    console.error('error: cannot connect to /Users/somebody/Library/mlcd.sock');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(state.room, null, 2));
  }
} else if (command === 'perm ls') {
  console.log(JSON.stringify(requests().filter(isPending), null, 2));
} else if (command === 'perm allow' || command === 'perm deny') {
  const all = requests();
  const request = all.find((one: Request): boolean => one.id === args[2] && isPending(one));
  if (request) {
    request.resolution = { state: command === 'perm allow' ? 'allowed' : 'denied' };
    put(requestsPath, all);
  } else {
    console.error(`error: no pending permission request matches \`${args[2]}\``);
    process.exitCode = 1;
  }
} else {
  console.error(`error: the stand-in does not know ${args.join(' ')}`);
  process.exitCode = 2;
}
