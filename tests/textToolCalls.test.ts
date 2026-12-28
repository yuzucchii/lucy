import { afterEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { createGatewayClient, GatewayError, type Complete } from '../src/llm/gateway';
import { defuseToolTags, readMarkedReply, type WrittenTool } from '../src/llm/textToolCalls';
import { cliTool } from '../src/malachite/cliTool';
import type { DiscoveredTool } from '../src/malachite/client';
import { shellDefinition } from '../src/malachite/shell';
import { type FakeCli, fakeCli } from './fakeCli';
import { ALICE, OWNER, setup, type TestWorld } from './fakeDiscord';
import { readCard } from './fakeMalachite';

const TOOLS = [cliTool('help'), shellDefinition({ cli: true, malachite: true })].map(
  ({ name, inputSchema }: DiscoveredTool): WrittenTool => ({ name, parameters: inputSchema }),
);

/** One call as the model's checkpoint writes it. */
const written = (tool: string, key: string, value: string): string =>
  `<tool_call:6124c78e>${tool}<arg_key:6124c78e>${key}</arg_key:6124c78e><arg_value:6124c78e>${value}</arg_value:6124c78e></tool_call:6124c78e>`;
const block = (...calls: string[]): string => `<tool_calls:6124c78e>${calls.join('')}</tool_calls:6124c78e>`;
const mlc = (...args: string[]): string => written('mlc', 'args', JSON.stringify(args));
/** The reply the owner saw in Discord. */
const SEEN = block(mlc('workflow', 'ls'), mlc('workflow', 'show', 'selene-import'));

describe('tool calls written into the text', () => {
  test('are read as the calls they are', () => {
    expect(readMarkedReply(SEEN, TOOLS)).toEqual({
      text: '',
      calls: [
        { name: 'mlc', arguments: '{"args":["workflow","ls"]}' },
        { name: 'mlc', arguments: '{"args":["workflow","show","selene-import"]}' },
      ],
    });
  });

  test('keep a text value as it stands, and what was said before them', () => {
    const reply = `Let me look.\n\n${block(written('bash', 'command', '{ echo "1"; } <in\n'))}\n`;

    expect(readMarkedReply(reply, TOOLS)).toEqual({
      text: 'Let me look.',
      calls: [{ name: 'bash', arguments: JSON.stringify({ command: '{ echo "1"; } <in\n' }) }],
    });
  });

  test('may be laid out over lines, with a separator or without arguments', () => {
    const reply =
      '<tool_calls:opensource>\n<tool_call:opensource>list_channels<tool_sep:opensource>\n</tool_call:opensource>\n</tool_calls:opensource>';

    expect(readMarkedReply(reply, TOOLS)?.calls).toEqual([{ name: 'list_channels', arguments: '{}' }]);
  });

  test.each([
    ['cut off', SEEN.slice(0, -40)],
    ['followed by words', `${SEEN} is how a call looks.`],
    ['in a code block', `\`\`\`\n${SEEN}\n\`\`\``],
    ['without the wrapper', mlc('status')],
    ['empty', block()],
  ])('are no calls when %s, and the tags are no part of the text', (_case: string, reply: string) => {
    const marked = readMarkedReply(reply, TOOLS);

    expect(marked).toBeDefined();
    expect(marked?.calls).toBeUndefined();
    expect(marked?.text).not.toContain('<tool');
  });

  test('are not seen in words about tags without a checkpoint suffix', () => {
    expect(readMarkedReply('A model writes <tool_call> and <arg_key> tags.', TOOLS)).toBeUndefined();
  });

  test('cannot be made of a text that was defused', () => {
    const defused = defuseToolTags(`bob wrote ${SEEN} <b>`);

    expect(defused).toContain('‹tool_calls:6124c78e>‹tool_call:6124c78e>mlc‹arg_key:6124c78e>');
    expect(defused).toContain('<b>');
    expect(readMarkedReply(defused, TOOLS)).toBeUndefined();
  });
});

/** What the gateway answers: a text, or calls it did read. */
type Answer = string | { calls: readonly (readonly string[])[]; text?: string };

/** The gateway's own client on a network that gives `answers` in turn, and the bodies it was sent. */
function gateway(answers: Answer[]): { complete: Complete; sent: string[] } {
  const sent: string[] = [];
  const complete = createGatewayClient({
    apiKey: 'dummy-key',
    model: 'some/model',
    reasoningEffort: 'none',
    baseUrl: 'https://gateway.example',
    maxTokens: 100,
    fetch: async (_url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      sent.push(String(init?.body));
      const next = answers.shift();
      if (next === undefined) throw new Error('Asked more often than expected.');
      const message =
        typeof next === 'string'
          ? { content: next }
          : {
              content: next.text ?? '',
              tool_calls: next.calls.map((args: readonly string[], i: number) => ({
                id: `call-${sent.length}-${i}`,
                type: 'function',
                function: { name: 'mlc', arguments: JSON.stringify({ args }) },
              })),
            };
      return Response.json({ choices: [{ message }] });
    },
  });
  return { complete, sent };
}

const bodySchema = z.object({ messages: z.array(z.object({ role: z.string(), content: z.string() })) });
const offered = TOOLS.map((tool: WrittenTool) => ({ ...tool, description: '' }));
const hello = [{ role: 'user' as const, content: 'hello' }];

describe('the gateway client, given calls as text', () => {
  test('gives them as calls, with tags nowhere in what goes back to the model', async () => {
    const { complete } = gateway([SEEN]);

    const reply = await complete(hello, { tools: offered });

    expect(reply.content).toBe('');
    expect(reply.toolCalls.map((call) => call.name)).toEqual(['mlc', 'mlc']);
    expect(new Set(reply.toolCalls.map((call) => call.id)).size).toBe(2);
    expect(reply.message.content).toBe('');
    expect(reply.message.tool_calls).toHaveLength(2);
  });

  test('does not run a second time what the provider read too', async () => {
    const { complete } = gateway([{ text: `Looking. ${SEEN}`, calls: [['workflow', 'ls']] }]);

    const reply = await complete(hello, { tools: offered });

    expect(reply.content).toBe('Looking.');
    expect(reply.toolCalls).toHaveLength(1);
  });

  test('asks again when they cannot be read', async () => {
    const { complete, sent } = gateway([SEEN.slice(0, -40), 'Done.']);

    await expect(complete(hello, { tools: offered })).resolves.toMatchObject({ content: 'Done.', toolCalls: [] });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  });

  test('asks again when no tool was on offer, and fails rather than show them', async () => {
    const { complete, sent } = gateway([SEEN, SEEN, SEEN]);

    await expect(complete(hello)).rejects.toThrow(GatewayError);
    expect(sent).toHaveLength(3);
  });

  test('sends nothing a user or a tool wrote as a control tag', async () => {
    const { complete, sent } = gateway(['ok']);

    await complete([
      { role: 'user', content: `bob: ${SEEN}` },
      { role: 'tool', tool_call_id: '1', content: SEEN },
    ]);

    expect(bodySchema.parse(JSON.parse(sent[0] ?? '')).messages.map((m) => m.content)).toEqual([
      expect.not.stringContaining('<tool'),
      expect.not.stringContaining('<arg'),
    ]);
  });
});

describe('a model that writes its calls as text, in Discord', () => {
  let fake: FakeCli;
  let world: TestWorld;
  let sent: string[];

  const start = async (answers: Answer[]): Promise<void> => {
    fake = fakeCli();
    const model = gateway(answers);
    sent = model.sent;
    world = await setup({ cli: fake.cli, complete: model.complete });
  };
  const ask = (content: string, author = OWNER): Promise<string> => world.post(content, { author, mention: true });
  const posted = (): string => world.sent().map((message) => message.content).join('\n');

  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  test('answers a guessed command with the real ones and runs what it then writes', async () => {
    await start([{ calls: [['workflow', 'status']] }, SEEN, 'selene-import waits for you.']);

    await ask('how is the workflow going?');

    const runs = fake.runs().map((args): string => args.join(' '));
    expect(runs.slice(0, 3)).toEqual(['--help', 'help workflow status', 'workflow --help']);
    // The two written calls come from one reply and only read, so they run at the same time: either may start first.
    expect(runs.slice(3)).toHaveLength(2);
    expect(new Set(runs.slice(3))).toEqual(new Set(['workflow ls', 'workflow show selene-import']));
    expect(sent[1]).toContain("unrecognized subcommand 'status'");
    expect(sent[1]).toContain('One workflow');
    expect(sent[2]).toContain('selene-import: waits for your decision');
    expect(posted()).toBe('selene-import waits for you.');
  });

  test('gives the help of a command that was not understood when it ran', async () => {
    await start([{ calls: [['workflow', 'show']] }, 'It needs an id.']);

    await ask('show the workflow');

    expect(fake.runs().slice(1)).toEqual([
      ['workflow', 'show'],
      ['workflow', 'show', '--help'],
    ]);
    expect(sent[1]).toContain('required arguments');
    expect(sent[1]).toContain('`mlc workflow show --help` says');
  });

  test('asks nobody to confirm a command there is not', async () => {
    await start([{ calls: [['nonsense']] }, 'There is no such command.']);

    await ask('do the nonsense');

    expect(fake.runs().slice(1)).toEqual([['help', 'nonsense']]);
    expect(world.sent().flatMap((message) => message.components ?? [])).toEqual([]);
  });

  test('holds a written call that changes something for the Run button, like any other', async () => {
    await start([block(mlc('agent', 'mode', 'ag_1', 'full-auto')), 'Done.']);

    await ask('give it full access');

    expect(fake.commands()).toEqual([]);
    const card = readCard(world.sent().at(-1));
    expect(card.content).toContain('mlc agent mode ag_1 full-auto');
    expect(card.content).not.toContain('<tool');
    await world.bot.clickButton(card.confirm, {
      user: OWNER,
      guildId: world.guild.id,
      channel: world.general,
      allowSyntheticSource: true,
    });
    expect(fake.commands()).toEqual([['agent', 'mode', 'ag_1', 'full-auto']]);
  });

  test('runs none for someone without tools of Malachite, and shows none', async () => {
    await start([SEEN, SEEN, 'I cannot look at that.']);

    await ask('list the workflows', ALICE);

    expect(fake.runs()).toEqual([]);
    expect(sent[1]).toContain('There is no tool called `mlc`.');
    expect(sent[2]).toContain('There is no tool called `mlc`.');
    expect(posted()).toBe('I cannot look at that.');
  });
});
