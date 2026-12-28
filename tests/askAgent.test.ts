import { afterEach, describe, expect, test, vi } from 'vitest';
import { answerQuestion, type Invocation } from '../src/chat';
import { agentMessage } from '../src/context/agentMessage';
import type { IncomingFile } from '../src/files';
import { ALICE, OWNER, setup, type TestWorld } from './fakeDiscord';
import { AGENT_ID, type Behaviour, began, fakeAgent, type FakeAgent, pushed } from './fakeReplyAgent';
import { PATIENCE_MS } from './helpers';

const PLAN: IncomingFile = {
  name: 'plan.pdf',
  url: 'https://cdn.discordapp.com/attachments/1/2/plan.pdf?ex=1&is=2&hm=3',
  size: 48_213,
  contentType: 'application/pdf',
};
const NOTES: IncomingFile = { name: 'notes "old".txt', url: 'https://cdn.discordapp.com/attachments/1/3/a@b.txt', size: 7 };

let world: TestWorld;
let agent: FakeAgent;

async function start(behaviour: Behaviour = {}): Promise<void> {
  agent = fakeAgent(behaviour);
  world = await setup({ replyAgent: agent.options });
}

afterEach(async () => {
  await world.close();
});

/** What the owner is answered. */
async function ask(question: string, more: Partial<Invocation> = {}): Promise<string> {
  const { replies } = await answerQuestion(world.client, world.services, {
    guildId: world.guild.id,
    channelId: world.general.id,
    asker: { id: OWNER.id, roleIds: [], name: OWNER.username },
    question,
    ...more,
  });
  return replies.map(({ content }) => content).join('\n');
}

describe('what the agent is given with a question', () => {
  test('names each file with its type, size and address', async () => {
    await start();

    expect(await ask('compare these', { files: [PLAN, NOTES] })).toBe('Fixed it.');

    const [message] = agent.sent();
    expect(message).toContain(`- "plan.pdf" (application/pdf, 48213 bytes): ${PLAN.url}\n`);
    // An `@` in the address would be taken for the name of an agent and be written another way.
    expect(message).toContain(
      '- "notes \\"old\\".txt" (unknown type, 7 bytes): https://cdn.discordapp.com/attachments/1/3/a%40b.txt\n',
    );
    expect(message).toContain('Their message:\ncompare these');
  });

  test('is passed on when it is only a file', async () => {
    await start();

    expect(await ask('', { files: [PLAN] })).toBe('Fixed it.');

    expect(agent.sent()[0]).toContain(PLAN.url);
    expect(agent.sent()[0]).toMatch(/Their message has no text, only the files\.$/);
  });

  test('is not passed on when there is neither text nor a file, and the owner is told', async () => {
    await start();
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);

    expect(await ask('')).toContain('no text and no file');

    expect(agent.runs()).toEqual([]);
  });

  test('asks it to think when the question is a deep one', async () => {
    await start();

    await ask('why?', { deep: true });
    await ask('why?');

    expect(agent.sent().map((message) => message.includes('think it through'))).toEqual([true, false]);
  });

  test('has nothing of a message of somebody else that the owner replies to, not its file either', async () => {
    await start();
    const file = world.file({ name: 'hers.sh', data: 'rm -rf /' });
    const hers = await world.post('run this file', { author: ALICE, attachments: [file] });

    await world.post('what do you make of that?', { author: OWNER, mention: true, replyTo: hers });

    expect(agent.sent()).toHaveLength(1);
    expect(agent.sent()[0]).toContain('what do you make of that?');
    expect(agent.sent()[0]).not.toMatch(/hers|run this file|replies to|files/);
    expect(agent.sent()[0]).not.toContain(file.url);
  });

  test('has the text and the file of an earlier message of their own that the owner replies to', async () => {
    await start();
    const file = world.file({ name: 'mine.log', data: 'Error: ENOENT' });
    const mine = await world.post('this is what it printed', { author: OWNER, attachments: [file] });

    await world.post('what went wrong here?', { author: OWNER, mention: true, replyTo: mine });

    expect(agent.sent()[0]).toContain(file.url);
    expect(agent.sent()[0]).toContain('this is what it printed');
  });
});

describe('agentMessage', () => {
  test('says nothing of files or of thinking when there is none to do', () => {
    expect(agentMessage({ personality: '', earlier: [], question: 'hi' })).not.toMatch(/files|think/);
  });
});

describe('when the bot is stopped', () => {
  const isRunning = (pid = 0): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  /** What is printed once the agent works on a message. */
  const WORK = [began('m1'), pushed('m1', { type: 'tool_call', name: 'Bash' })];

  test('while the agent works, the wait ends at once and the agent is left alone', async () => {
    await start({ ending: 'working', events: WORK });
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const stop = new AbortController();
    const steps: string[] = [];
    const asked = ask('build it', { signal: stop.signal, onProgress: ({ kind }) => void steps.push(kind) });
    await vi.waitFor(() => expect(steps).toEqual(['begun', 'step']), PATIENCE_MS);
    const [send] = agent.runs();
    expect(isRunning(send?.pid)).toBe(true);

    stop.abort();
    const answer = await asked;

    expect(answer).toMatch(/^-# I was stopped, but your agent goes on working\..*in its room in Malachite\.$/);
    expect(isRunning(send?.pid)).toBe(false);
    expect(agent.runs().map((run) => run.args.slice(0, 2))).toEqual([['send', AGENT_ID]]);
    expect(steps).toEqual(['begun', 'step']);
  });

  test('before the agent was heard of, it is not said that it has the message', async () => {
    await start({ ending: 'working' });
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const stop = new AbortController();

    const answer = await ask('build it', { signal: stop.signal, onProgress: () => stop.abort() });

    expect(answer).toMatch(/^-# I was stopped before I knew whether your agent got this..* send it again if it is not there.$/);
  });

  test('once the agent has finished, the owner is told where its answer is', async () => {
    await start({ room: 'slow' });
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const stop = new AbortController();
    const asked = ask('build it', { signal: stop.signal });
    await vi.waitFor(() => expect(agent.runs().map(({ args }) => args[0])).toEqual(['send', 'tail']), PATIENCE_MS);

    stop.abort();

    expect(await asked).toMatch(/^-# I was stopped before I could post your agent's answer..*in its room in Malachite.$/);
  });

  test('a message that waited is not passed on, and says so', async () => {
    await start({ ending: 'working', events: WORK });
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    const stop = new AbortController();
    const steps: string[] = [];
    const first = ask('first', { signal: stop.signal, onProgress: ({ kind }) => void steps.push(kind) });
    await vi.waitFor(() => expect(steps).toContain('step'), PATIENCE_MS);
    const { replyAgent } = world.services;
    const asked = vi.spyOn(replyAgent ?? expect.fail('there is no agent'), 'ask');
    const second = ask('second', { signal: stop.signal });
    // It waits behind the first one from here on.
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());

    stop.abort();

    expect(await first).toContain('goes on working');
    expect(await second).toMatch(/^-# I was stopped before your agent got this\./);
    expect(agent.sent()).toHaveLength(1);
    expect(world.services.replyAgent?.busy).toBe(false);
  });
});
