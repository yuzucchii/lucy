import { z } from 'zod';
import { redactSecrets } from './redact';

/** What the owner is told while the agent works on their message. */
export type ReplyProgress =
  /** The message has its turn: from now on the agent works on it. `turn` is what the agent is stopped by meanwhile. */
  | { kind: 'begun'; turn: string }
  /** It used a tool: the `count`th time for this message. */
  | { kind: 'step'; count: number; tool: string; about?: string }
  /**
   * It wrote: `text` is all of the message it is writing, as far as it can be shown. It is empty again when the agent
   * begins another message.
   */
  | { kind: 'text'; text: string }
  /**
   * It may not go on before the owner allows something: `action` says what kind of thing, `detail` is the command,
   * path, host or tool input it is about, and `exact` whether nothing in `detail` had to be blanked out.
   */
  | { kind: 'approval'; id: string; action: string; detail: string; exact: boolean; reason: string }
  /** What it asked for under `id` was allowed or denied. */
  | { kind: 'decided'; id: string; allowed: boolean }
  /** What it asked for under `id` waits for no answer any more, because the agent was stopped. */
  | { kind: 'withdrawn'; id: string }
  /** It left a plan or questions for the owner to answer in Malachite. */
  | { kind: 'card'; title: string };

/** A permission the agent waits for. */
export type Approval = Extract<ReplyProgress, { kind: 'approval' }>;

const partSchema = z.object({
  type: z.string(),
  // Only for the preview: a part that has something else here still counts for all the rest.
  text: z.string().optional().catch(undefined),
  name: z.string().optional(),
  title: z.string().optional(),
  input: z.unknown().optional(),
});

type Part = z.infer<typeof partSchema>;

/** What a tool call says about itself, for the tools that do. */
const aboutSchema = z.object({ description: z.string().optional(), title: z.string().optional() });

/** What a permission is asked for, as Malachite writes it. */
const subjectSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('command'), command: z.string() }),
  z.object({ type: z.literal('write_outside'), path: z.string() }),
  z.object({ type: z.literal('network'), host: z.string() }),
  z.object({ type: z.literal('tool'), name: z.string(), input: z.unknown() }),
]);

type Subject = z.infer<typeof subjectSchema>;

/** The events of `mlc send --wait --json` that are read; it prints others, which say nothing to the owner. */
const eventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('message_created'),
    data: z.object({
      id: z.string(),
      author: z.object({ type: z.string(), id: z.string().optional() }),
      parts: z.array(partSchema),
    }),
  }),
  z.object({
    event: z.literal('message_delta'),
    data: z.object({
      id: z.string(),
      delta: z.object({
        type: z.string(),
        part: partSchema.optional(),
        index: z.number().optional().catch(undefined),
        text: z.string().optional().catch(undefined),
      }),
    }),
  }),
  z.object({
    event: z.enum(['permission_requested', 'permission_resolved']),
    data: z.object({
      id: z.string(),
      agent: z.string(),
      reason: z.string(),
      subject: subjectSchema,
      resolution: z.object({ state: z.enum(['pending', 'allowed', 'denied']) }),
    }),
  }),
]);

type Event = z.infer<typeof eventSchema>;
type Delta = Extract<Event, { event: 'message_delta' }>['data']['delta'];

/** One printed line as an event. A line that is none does not pass. */
const lineSchema = z
  .string()
  .transform((line: string, ctx: z.core.$RefinementCtx<string>): unknown => {
    try {
      return JSON.parse(line);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Not a line of JSON.' });
      return z.NEVER;
    }
  })
  .pipe(eventSchema);

/**
 * An id as Malachite writes it in JSON: without the prefix that says what it is of.
 *
 * @param id An agent's id, in either form.
 * @returns It without the prefix, in capitals.
 */
export function bareId(id: string): string {
  return id.replace(/^ag_/, '').toUpperCase();
}

/** The text of a part, which may have none yet; undefined for a part that is something else. */
function textOf({ type, text = '' }: Part): string | undefined {
  return type === 'text' ? text : undefined;
}

/**
 * The last word of a text when it may not be written to its end. Where words are not set apart by spaces, a letter ends
 * one, and a word of letters has ended when marks follow it, such as a full stop.
 */
const LAST_WORD = /(?<![^\s\p{Lo}])(?!\p{L}*[^\s\p{L}\p{N}]+$)[^\s\p{Lo}]+$/u;

/** How many characters at the end of a text are the beginning of one of the secrets. */
function begunSecret(text: string, secrets: readonly string[]): number {
  const begun = (secret: string): number => {
    let length = Math.min(secret.length - 1, text.length);
    while (length > 0 && !text.endsWith(secret.slice(0, length))) length--;
    return Math.max(length, 0);
  };
  return Math.max(0, ...secrets.map(begun));
}

/**
 * What of a text that is still being written can be shown once it is redacted. Its last word waits until it is written
 * to its end, because it may be the first part of a credential, which is known only by its whole.
 */
function finished(text: string, secrets: readonly string[]): string {
  const held = Math.max(begunSecret(text, secrets), LAST_WORD.exec(text)?.[0].length ?? 0);
  return text.slice(0, text.length - held);
}

/**
 * Takes away the last word of a text that was cut off, unless it was written to its end: it may be the first part of a
 * credential, and what would tell so was never written.
 *
 * @param text The text, as far as it was written.
 * @param secrets What must not be shown.
 * @returns The text, with `…` where something is missing. It still has to be redacted.
 */
export function withoutCutOff(text: string, secrets: readonly string[]): string {
  const whole = finished(text, secrets);
  return whole === text ? text : `${whole}…`;
}

/** The message the agent is writing: the text of each of its parts, undefined for one that is no text. */
interface Written {
  id: string;
  texts: (string | undefined)[];
}

/** All of a message that can be shown by now, its parts set apart as in the answer. */
function previewOf({ texts }: Written, secrets: readonly string[]): string {
  // A part that another one follows is written to its end.
  const parts = [...texts.slice(0, -1), finished(texts.at(-1) ?? '', secrets)];
  return redactSecrets(parts.filter(Boolean).join('\n\n'), secrets);
}

/** What a subject asks to do, and to what. */
function wanted(subject: Subject): { action: string; detail: string } {
  switch (subject.type) {
    case 'command':
      return { action: 'run a command', detail: subject.command };
    case 'write_outside':
      return { action: 'write a file outside its workspace', detail: subject.path };
    case 'network':
      return { action: 'reach a host', detail: subject.host };
    case 'tool':
      // As code, or Discord would take the underscores of a name for marks and not show them.
      return { action: `use the tool \`${subject.name}\``, detail: JSON.stringify(subject.input, null, 2) };
  }
}

/**
 * Reads what `mlc send --wait --json` prints, line by line, for what the owner should see of the agent's work. The text
 * is a preview: where the lines leave something out or come in another order, it lacks that, and the answer does not
 * depend on it.
 *
 * @param agentId The agent: what others in its room do is left out.
 * @param secrets Blanked out of everything that is passed on.
 * @param report Told each thing to show, in the order it happened.
 * @returns Takes the next line.
 */
export function progressReader(
  agentId: string,
  secrets: readonly string[],
  report: (progress: ReplyProgress) => void,
): (line: string) => void {
  const agent = bareId(agentId);
  /** The messages the agent has begun since the wait started. */
  const own = new Set<string>();
  /** The permissions that were reported and are still open. */
  const open = new Set<string>();
  let count = 0;
  let writing: Written | undefined;
  /** The text that was reported last. */
  let shown = '';
  const redacted = (text: string): string => redactSecrets(text, secrets);

  const showText = (): void => {
    const text = writing ? previewOf(writing, secrets) : '';
    if (text === shown) return;
    shown = text;
    report({ kind: 'text', text });
  };

  const readPart = (part: Part): void => {
    if (part.type === 'tool_call' && part.name) {
      const input = aboutSchema.safeParse(part.input);
      const about = input.success ? (input.data.description ?? input.data.title) : undefined;
      report({ kind: 'step', count: ++count, tool: part.name, about: about && redacted(about) });
    } else if (part.type === 'decision' && part.title) {
      report({ kind: 'card', title: redacted(part.title) });
    }
  };

  /** Adds text to a part, or a part to the message; what fits nowhere is left out. */
  const readDelta = (id: string, { type, part, index, text }: Delta): void => {
    const texts = writing?.id === id ? writing.texts : undefined;
    if (type === 'push' && part) {
      texts?.push(textOf(part));
      readPart(part);
    } else if (type === 'text' && index !== undefined && text !== undefined) {
      const before = texts?.[index];
      if (texts && before !== undefined) texts[index] = before + text;
    }
    showText();
  };

  return (line: string): void => {
    const parsed = lineSchema.safeParse(line);
    if (!parsed.success) return;
    const event: Event = parsed.data;
    if (event.event === 'message_created') {
      const { id, author, parts } = event.data;
      if (author.type !== 'agent' || bareId(author.id ?? '') !== agent) return;
      if (own.has(id)) return;
      own.add(id);
      writing = { id, texts: parts.map(textOf) };
      parts.forEach(readPart);
      showText();
    } else if (event.event === 'message_delta') {
      const { id, delta } = event.data;
      if (own.has(id)) readDelta(id, delta);
    } else {
      const { id, reason, subject, resolution } = event.data;
      if (bareId(event.data.agent) !== agent) return;
      if (resolution.state === 'pending') {
        if (open.has(id)) return;
        open.add(id);
        const { action, detail } = wanted(subject);
        const readable = redacted(detail);
        const exact = readable === detail;
        report({ kind: 'approval', id, action, detail: readable, exact, reason: redacted(reason) });
      } else if (open.delete(id)) {
        report({ kind: 'decided', id, allowed: resolution.state === 'allowed' });
      }
    }
  };
}
