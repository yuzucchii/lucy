import { z } from 'zod';
import { redactSecrets } from './redact';

/** What the owner is told while the agent works on their message. */
export type ReplyProgress =
  /** It used a tool: the `count`th time for this message. */
  | { kind: 'step'; count: number; tool: string; about?: string }
  /**
   * It may not go on before the owner allows something: `action` says what kind of thing, `detail` is the command,
   * path, host or tool input it is about, and `exact` whether nothing in `detail` had to be blanked out.
   */
  | { kind: 'approval'; id: string; action: string; detail: string; exact: boolean; reason: string }
  /** What it asked for under `id` was allowed or denied. */
  | { kind: 'decided'; id: string; allowed: boolean }
  /** It left a plan or questions for the owner to answer in Malachite. */
  | { kind: 'card'; title: string };

/** A permission the agent waits for. */
export type Approval = Extract<ReplyProgress, { kind: 'approval' }>;

const partSchema = z.object({
  type: z.string(),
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
    data: z.object({ id: z.string(), delta: z.object({ type: z.string(), part: partSchema.optional() }) }),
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
 * Reads what `mlc send --wait --json` prints, line by line, for what the owner should see of the agent's work.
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
  const redacted = (text: string): string => redactSecrets(text, secrets);

  const readPart = (part: Part): void => {
    if (part.type === 'tool_call' && part.name) {
      const input = aboutSchema.safeParse(part.input);
      const about = input.success ? (input.data.description ?? input.data.title) : undefined;
      report({ kind: 'step', count: ++count, tool: part.name, about: about && redacted(about) });
    } else if (part.type === 'decision' && part.title) {
      report({ kind: 'card', title: redacted(part.title) });
    }
  };

  return (line: string): void => {
    const parsed = lineSchema.safeParse(line);
    if (!parsed.success) return;
    const event: Event = parsed.data;
    if (event.event === 'message_created') {
      const { id, author, parts } = event.data;
      if (author.type !== 'agent' || bareId(author.id ?? '') !== agent) return;
      own.add(id);
      parts.forEach(readPart);
    } else if (event.event === 'message_delta') {
      const { id, delta } = event.data;
      if (own.has(id) && delta.type === 'push' && delta.part) readPart(delta.part);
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
