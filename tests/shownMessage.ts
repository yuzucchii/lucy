import { z } from 'zod';

const componentSchema = z.looseObject({
  type: z.number(),
  custom_id: z.string().optional(),
  label: z.string().optional(),
  url: z.string().optional(),
  style: z.number().optional(),
  disabled: z.boolean().optional(),
  placeholder: z.string().optional(),
  emoji: z.looseObject({ name: z.string().nullish() }).optional(),
  options: z.array(z.looseObject({ label: z.string(), value: z.string() })).optional(),
  content: z.string().optional(),
  get components() {
    return z.array(componentSchema).optional();
  },
  get accessory() {
    return componentSchema.optional();
  },
});

type Component = z.infer<typeof componentSchema>;

/** A text block of a message, as Discord shows it. */
const embedSchema = z.object({
  title: z.string().default(''),
  description: z.string().default(''),
  fields: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
  footer: z.object({ text: z.string() }).optional(),
});

/** A text block of a message. */
export type ShownEmbed = z.infer<typeof embedSchema>;

const messageSchema = z.object({
  id: z.string(),
  channel_id: z.string(),
  content: z.string().default(''),
  flags: z.number().default(0),
  edited_timestamp: z.string().nullish(),
  attachments: z.array(z.object({ filename: z.string(), url: z.string() })).default([]),
  embeds: z.array(embedSchema).default([]),
  components: z.array(componentSchema).default([]),
  message_reference: z.object({ message_id: z.string().optional() }).nullish(),
});

/** A button as people see it. */
export interface ShownButton {
  /** What is written on it. */
  label: string;
  /** The emoji on it. */
  emoji?: string;
  /** What names it when it is pressed; none on one that opens an address. */
  customId?: string;
  /** The address it opens. */
  url?: string;
  /** Its colour, as Discord numbers them. */
  style?: number;
  /** Whether it cannot be pressed. */
  disabled: boolean;
}

/** A select menu as people see it. */
export interface ShownSelect {
  /** What names it when something is chosen. */
  customId: string;
  /** What is written in it while nothing is chosen. */
  placeholder?: string;
  /** What there is to choose; none for one that offers people, roles or channels. */
  options: { label: string; value: string }[];
  /** Whether nothing can be chosen. */
  disabled: boolean;
}

/** A message as it stands in a channel. */
export interface ShownMessage {
  /** Its id. */
  id: string;
  /** The channel it is in. */
  channelId: string;
  /** Its text. */
  content: string;
  /** The texts of a message that is made of components alone. */
  texts: string[];
  /** Its text blocks. */
  embeds: ShownEmbed[];
  /** Its buttons, from the first to the last. */
  buttons: ShownButton[];
  /** Its select menus. */
  selects: ShownSelect[];
  /** The files under it. */
  files: { name: string; url: string }[];
  /** The message it replies to. */
  replyTo?: string;
  /** Its flags, such as the one that keeps it from making a sound. */
  flags: number;
  /** Whether it has been edited. */
  edited: boolean;
}

/** The number Discord has for a button, and those for select menus. */
const BUTTON = 2;
const SELECTS: ReadonlySet<number> = new Set([3, 5, 6, 7, 8]);

/** A component and everything in it. */
function withParts(component: Component): Component[] {
  const { components = [], accessory } = component;
  return [component, ...components.flatMap(withParts), ...(accessory ? withParts(accessory) : [])];
}

/**
 * Reads a message as people see it.
 *
 * @param payload The message as Discord gives it.
 * @returns What it shows.
 */
export function readShown(payload: unknown): ShownMessage {
  const message = messageSchema.parse(payload);
  const parts = message.components.flatMap(withParts);
  return {
    id: message.id,
    channelId: message.channel_id,
    content: message.content,
    texts: parts.flatMap(({ content }: Component): string[] => (content === undefined ? [] : [content])),
    embeds: message.embeds,
    buttons: parts
      .filter(({ type }: Component): boolean => type === BUTTON)
      .map(({ label = '', emoji, custom_id: customId, url, style, disabled = false }: Component): ShownButton => ({
        label,
        emoji: emoji?.name ?? undefined,
        customId,
        url,
        style,
        disabled,
      })),
    selects: parts
      .filter(({ type }: Component): boolean => SELECTS.has(type))
      .map(({ custom_id: customId = '', placeholder, options = [], disabled = false }: Component): ShownSelect => ({
        customId,
        placeholder,
        options: options.map(({ label, value }: { label: string; value: string }) => ({ label, value })),
        disabled,
      })),
    files: message.attachments.map(({ filename, url }: { filename: string; url: string }) => ({ name: filename, url })),
    replyTo: message.message_reference?.message_id,
    flags: message.flags,
    edited: typeof message.edited_timestamp === 'string',
  };
}
