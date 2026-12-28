import type { ApiInteractionPayload, ApiMessage } from '@slipher/testing';
import { InteractionResponseType } from 'seyfert';
import { z } from 'zod';
import type { ShownMessage } from '../shownMessage';
import { DiscordRefusal, type Messages } from './messages';

/** How long the program has for its first answer to an interaction. */
const ANSWER_MS = 3_000;

/** How Discord names the first answer to an interaction. */
const ORIGINAL = '@original';

const callbackSchema = z.object({
  type: z.number(),
  data: z.looseObject({ flags: z.number().nullish() }).nullish(),
});

/** What someone did with the program, as they see it. */
export interface Interaction {
  /** The program's answers as they stand now, also those only this person sees. */
  answers: () => ShownMessage[];
  /** Whether the program has answered in any way, be it only that it heard of a pressed button. */
  isAnswered: () => boolean;
  /** Whether it has not and no longer can: Discord then shows that the application did not respond. */
  isGone: () => boolean;
}

/** An interaction as Discord keeps it. */
interface Kept {
  payload: ApiInteractionPayload;
  begun: number;
  isAnswered: boolean;
  /** The message that `@original` names, once there is one. */
  original?: string;
  /** The ids of the messages that answer it. */
  answers: string[];
}

function isLate({ begun, isAnswered }: Kept): boolean {
  return !isAnswered && Date.now() - begun > ANSWER_MS;
}

/** What people do with the program through commands and buttons, and what it answers. */
export class Interactions {
  /** Every interaction, by its token. */
  private readonly kept = new Map<string, Kept>();

  /**
   * @param messages Where the answers are.
   */
  constructor(
    /** Where the answers are. */
    private readonly messages: Messages,
  ) {}

  /**
   * Notes that somebody has done something. From now on the program has three seconds.
   *
   * @param payload What the program is told of it.
   * @returns What comes of it.
   */
  begin(payload: ApiInteractionPayload): Interaction {
    const kept: Kept = { payload, begun: Date.now(), isAnswered: false, original: payload.message?.id, answers: [] };
    this.kept.set(payload.token, kept);
    return {
      answers: (): ShownMessage[] =>
        kept.answers.flatMap((id: string): ShownMessage[] => this.messages.edits(id).slice(-1)),
      isAnswered: (): boolean => kept.isAnswered,
      isGone: (): boolean => isLate(kept),
    };
  }

  /**
   * Takes the first answer to an interaction.
   *
   * @param token The interaction's token.
   * @param input What the program sent.
   * @returns What Discord says to it when it is asked to. Throws a {@link DiscordRefusal} when it is late or not the first.
   */
  answer(token: string, input: unknown): object {
    const kept = this.find(token);
    if (isLate(kept)) throw new DiscordRefusal(404, 10062, 'Unknown interaction');
    if (kept.isAnswered) throw new DiscordRefusal(400, 40060, 'Interaction has already been acknowledged.');
    const { type, data } = callbackSchema.parse(input);
    let message: ApiMessage | undefined;
    switch (type) {
      case InteractionResponseType.ChannelMessageWithSource:
        message = this.write(kept, data);
        kept.original = message.id;
        break;
      case InteractionResponseType.DeferredChannelMessageWithSource:
        message = this.write(kept, data, true);
        kept.original = message.id;
        break;
      case InteractionResponseType.DeferredMessageUpdate:
        break;
      default:
        throw new Error(`The Discord of the test does not know an answer to an interaction of type ${type}.`);
    }
    kept.isAnswered = true;
    return { interaction: { id: kept.payload.id, type: kept.payload.type }, resource: { type, message } };
  }

  /**
   * Finds one of its messages.
   *
   * @param token The interaction's token.
   * @param messageId The message, or `@original`.
   * @returns The id of the message.
   */
  messageOf(token: string, messageId: string): string {
    const { original, isAnswered } = this.find(token);
    if (!isAnswered) throw new DiscordRefusal(404, 10015, 'Unknown Webhook');
    if (messageId !== ORIGINAL) return messageId;
    if (original === undefined) throw new DiscordRefusal(404, 10008, 'Unknown Message');
    return original;
  }

  private write(kept: Kept, input: unknown, isWaiting?: boolean): ApiMessage {
    const message = this.messages.create(kept.payload.channel_id, input, isWaiting);
    kept.answers.push(message.id);
    return message;
  }

  private find(token: string): Kept {
    const kept = this.kept.get(token);
    if (!kept) throw new DiscordRefusal(404, 10015, 'Unknown Webhook');
    return kept;
  }
}
