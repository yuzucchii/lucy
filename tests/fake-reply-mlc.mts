// Stands in for `mlc` and the agent behind it. Started as `fake-reply-mlc.mts <folder> <arguments of mlc...>`, it keeps
// the agent's room in <folder>/state.json and what it waits to be allowed in <folder>/requests.json, logs every run to
// <folder>/log.jsonl, and does for `send --wait`, `agent on`, `tail --json` and `perm` what the real program was read
// to do: ids without prefix in the JSON, a text part left empty where the agent thought, exit 3 for an agent that is
// off and 124 when the wait runs out, a wait that goes on while a request is pending, and no answer to a request that
// is not pending any more.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const stateSchema = z.object({
  answer: z.string(),
  ending: z.enum(['done', 'silent', 'failed', 'timeout', 'broken', 'held']),
  on: z.boolean(),
  /** What `send --wait --json` prints while the agent works, one per line. */
  events: z.array(z.json()),
  room: z.array(z.json()),
});

const requestsSchema = z.array(z.looseObject({ id: z.string(), resolution: z.looseObject({ state: z.string() }) }));
type Request = z.infer<typeof requestsSchema>[number];

const [folder = '', ...args] = process.argv.slice(2);
const statePath = join(folder, 'state.json');
const requestsPath = join(folder, 'requests.json');
const state = stateSchema.parse(JSON.parse(readFileSync(statePath, 'utf8')));
const input = args[0] === 'send' ? readFileSync(0, 'utf8') : '';
appendFileSync(join(folder, 'log.jsonl'), `${JSON.stringify({ args, input, env: Object.keys(process.env) })}\n`);

const requests = (): Request[] => requestsSchema.parse(JSON.parse(readFileSync(requestsPath, 'utf8')));
const isPending = (request: Request): boolean => request.resolution.state === 'pending';

/** Waits until nothing is pending, as `send --wait` does, or gives up when a test never answers. */
function answered(): Promise<boolean> {
  const deadline = Date.now() + 10_000;
  return new Promise((done: (answered: boolean) => void): void => {
    const timer = setInterval((): void => {
      const waiting = requests().some(isPending);
      if (waiting && Date.now() < deadline) return;
      clearInterval(timer);
      done(!waiting);
    }, 20);
  });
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
    } else if (state.ending !== 'held') {
      finish();
    } else if (await answered()) {
      for (const request of requests()) console.log(JSON.stringify({ event: 'permission_resolved', data: request }));
      finish();
    } else {
      runOut();
    }
  }
  writeFileSync(statePath, JSON.stringify(state));
} else if (command === 'agent on') {
  state.on = true;
  console.log('lucy is on');
  writeFileSync(statePath, JSON.stringify(state));
} else if (args[0] === 'tail') {
  console.log(JSON.stringify(state.room, null, 2));
} else if (command === 'perm ls') {
  console.log(JSON.stringify(requests().filter(isPending), null, 2));
} else if (command === 'perm allow' || command === 'perm deny') {
  const all = requests();
  const request = all.find((one: Request): boolean => one.id === args[2] && isPending(one));
  if (request) {
    request.resolution = { state: command === 'perm allow' ? 'allowed' : 'denied' };
    // Put in place whole, for the `send` that reads it meanwhile.
    writeFileSync(`${requestsPath}.new`, JSON.stringify(all));
    renameSync(`${requestsPath}.new`, requestsPath);
  } else {
    console.error(`error: no pending permission request matches \`${args[2]}\``);
    process.exitCode = 1;
  }
} else {
  console.error(`error: the stand-in does not know ${args.join(' ')}`);
  process.exitCode = 2;
}
