import { SeyfertError } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { ReplyProgress } from '../src/malachite/replyProgress';
import { type Posted, type ProgressDisplay, progressDisplay } from '../src/discord/progress';
import { NO_MENTIONS, type Reply } from '../src/discord/reply';

const MINUTE = 60_000;
const BEGUN: ReplyProgress = { kind: 'begun', turn: 'turn-1' };
/** The button that stops the agent for this message and for no other. */
const STOP = 'agent:stop:turn-1';

/** One write to the channel. */
interface Write {
  at: number;
  message: number;
  content: string;
  buttons: string[];
  ping?: boolean;
}

const buttonSchema = z.object({ custom_id: z.string() });
const idsOf = ({ components = [] }: Reply): string[] =>
  components.flatMap((row) => row.components.map((button) => buttonSchema.parse(button.toJSON()).custom_id));

describe('the status of the agent', () => {
  let writes: Write[];
  let failures: unknown[];
  let refusals: Error[];
  let latency: number;
  let display: ProgressDisplay;

  beforeEach(() => {
    vi.useFakeTimers();
    [writes, failures, refusals, latency] = [[], [], [], 0];
    const start = Date.now();
    let posted = 0;
    const write = async (message: number, reply: Reply, ping?: boolean): Promise<void> => {
      const { content, allowed_mentions: mentions } = reply;
      expect(mentions).toBe(NO_MENTIONS);
      writes.push({ at: Date.now() - start, message, content, buttons: idsOf(reply), ping });
      if (latency) await new Promise<void>((done) => void setTimeout(done, latency));
      const refusal = refusals.shift();
      if (refusal) throw refusal;
    };
    display = progressDisplay(
      async (reply: Reply, ping: boolean): Promise<Posted> => {
        const message = ++posted;
        await write(message, reply, ping);
        return { edit: (next: Reply) => write(message, next) };
      },
      (error: unknown): void => void failures.push(error),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const step = (count: number): ReplyProgress => ({ kind: 'step', count, tool: 'Bash', about: 'Run the tests' });
  const text = (words: string): void => display.show({ kind: 'text', text: words });
  const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  const contents = (): string[] => writes.map(({ content }) => content);

  test('shows the step at once, silently and with a Stop button, and collapses to a line without it', async () => {
    display.show(BEGUN);
    display.show(step(1));
    await pass(3 * MINUTE + 100);
    await display.close();

    expect(writes[0]).toEqual({
      at: 0,
      message: 1,
      content: '-# ⚙ Step 1: `Bash` · Run the tests',
      buttons: [STOP],
      ping: false,
    });
    expect(writes.at(-1)).toMatchObject({ message: 1, content: '-# ⚙ 1 step · 3 min', buttons: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('shows the text under it, written at most every 1.5 s, and always the newest', async () => {
    display.show(BEGUN);
    display.show(step(1));
    for (let index = 1; index <= 100; index++) {
      text('word '.repeat(index));
      await pass(100);
    }

    const times = writes.map(({ at }) => at);
    expect(times.length).toBeGreaterThan(5);
    times.slice(1).forEach((at, index) => expect(at - (times[index] ?? 0)).toBeGreaterThanOrEqual(1_500));
    await pass(1_500);
    expect(contents().at(-1)).toBe(`-# ⚙ Step 1: \`Bash\` · Run the tests\n${'word '.repeat(100).trimEnd()}`);
  });

  test('counts the 1.5 s from when Discord took the last write', async () => {
    latency = 2_000;
    display.show(step(1));
    text('one ');
    await pass(100);
    text('two ');
    await pass(3_300);
    expect(writes).toHaveLength(1);
    await pass(200);
    expect(contents().at(-1)).toContain('two');
  });

  test('is not written again when nothing has changed', async () => {
    display.show(step(1));
    await pass(1_000);
    display.show(step(1));
    text('');
    await pass(58_000);

    expect(writes).toHaveLength(1);
  });

  test('moves the time on once a minute without any news', async () => {
    display.show(BEGUN);
    display.show(step(1));
    await pass(MINUTE - 1);
    expect(writes).toHaveLength(1);
    await pass(1);
    expect(contents().at(-1)).toBe('-# ⚙ Step 1: `Bash` · Run the tests · 1 min');
    await pass(64 * MINUTE);

    expect(writes).toHaveLength(66);
    expect(contents().at(-1)).toBe('-# ⚙ Step 1: `Bash` · Run the tests · 1 h 5 min');
  });

  test('comes after three seconds when there is no step, and not at all for a quick answer', async () => {
    display.show(BEGUN);
    await pass(2_999);
    expect(writes).toEqual([]);
    await pass(1);
    expect(writes).toMatchObject([{ content: '-# ⚙ Working', buttons: [STOP] }]);
    await display.close();
    expect(contents().at(-1)).toBe('-# ⚙ under a minute');
  });

  test('writes nothing when the wait ends before there was anything to show', async () => {
    display.show(BEGUN);
    text('Quick ');
    await pass(1_000);
    await display.close();
    await pass(10 * MINUTE);

    expect(writes).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('keeps to the last lines of a long text, whole and at most 900 characters', async () => {
    display.show(step(1));
    text(Array.from({ length: 200 }, (_, line) => `line ${line} of it`).join('\n'));
    await pass(2_000);

    const [, ...lines] = (contents().at(-1) ?? '').split('\n');
    expect(lines.join('\n').length).toBeLessThanOrEqual(900);
    expect(lines.length).toBeGreaterThan(40);
    expect(lines.at(-1)).toBe('line 199 of it');
    expect(lines.every((line) => /^line \d+ of it$/.test(line))).toBe(true);
  });

  test('opens a code block again that began before the cut, and closes the one that is still open', async () => {
    const code = Array.from({ length: 100 }, (_, line) => `console.log(${line});`).join('\n');
    display.show(step(1));
    text(`Like this:\n\`\`\`ts\n${code}`);
    await pass(2_000);

    const shown = (contents().at(-1) ?? '').split('\n').slice(1);
    expect(shown[0]).toBe('```');
    expect(shown[1]).toMatch(/^console\.log\(\d+\);$/);
    expect(shown.slice(-2)).toEqual(['console.log(99);', '```']);
    expect(shown.join('\n').length).toBeLessThanOrEqual(900);

    text(`${`\`\`\`\n${code}\n\`\`\``}\nThat was it.`);
    await pass(2_000);
    expect(contents().at(-1)?.split('```')).toHaveLength(3);
    expect(contents().at(-1)).toMatch(/\n```\nThat was it\.$/);
  });

  test('cuts one endless line between words, and never within an emoji', async () => {
    display.show(step(1));
    text('word '.repeat(400));
    await pass(2_000);
    expect(contents().at(-1)?.split('\n')[1]).toMatch(/^word( word)+$/);

    text('😀'.repeat(800) + 'x');
    await pass(2_000);
    const line = contents().at(-1)?.split('\n')[1] ?? '';
    expect(line.isWellFormed()).toBe(true);
    expect(line.length).toBeLessThanOrEqual(900);
  });

  test('rests for a minute when Discord refuses a write, and then shows what is true by then', async () => {
    display.show(step(1));
    await pass(1_500);
    refusals.push(new Error('no'));
    display.show(step(2));
    await pass(1);
    expect(failures).toHaveLength(1);
    display.show(step(3));
    await pass(MINUTE - 10);
    expect(writes).toHaveLength(2);
    await pass(10);

    expect(contents().at(-1)).toContain('Step 3');
  });

  test('is posted anew when it was deleted', async () => {
    display.show(BEGUN);
    display.show(step(1));
    await pass(1_500);
    refusals.push(new SeyfertError('API_ERROR', { metadata: { status: 404 } }));
    display.show(step(2));
    await pass(MINUTE + 1);

    expect(writes.at(-1)).toMatchObject({ message: 2, buttons: [STOP] });
  });

  test('leaves approvals a message of their own that notifies, and settles one that was withdrawn', async () => {
    const approval = { id: 'p1', action: 'run a command', detail: 'npm test', exact: true, reason: '' };
    display.show(step(1));
    display.show({ kind: 'approval', ...approval });
    text('Waiting. ');
    await pass(2_000);
    display.show({ kind: 'withdrawn', id: 'p1' });
    display.show({ kind: 'withdrawn', id: 'unknown' });
    await display.close();

    const [card, settled, ...more] = writes.filter(({ message }) => message === 2);
    expect(card).toMatchObject({ ping: true, buttons: ['approval:allow:p1', 'approval:deny:p1'] });
    expect(settled?.content).toContain('⏹ Stopped before you answered: to run a command');
    expect(settled?.buttons).toEqual([]);
    expect(more).toEqual([]);
    expect(writes.at(-1)).toMatchObject({ message: 1, content: '-# ⚙ 1 step' });
  });

  test('still posts the line at the end when the wait is over before the first step was written', async () => {
    display.show(step(1));
    await display.close();

    expect(writes).toMatchObject([{ content: '-# ⚙ 1 step', buttons: [], ping: false }]);
  });
});
