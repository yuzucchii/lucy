import {
  type AutocompleteInteraction,
  Command,
  type CommandContext,
  createBooleanOption,
  createStringOption,
  Declare,
  Middlewares,
  Options,
  SubCommand,
} from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
import { Refusal } from '../refusal';
import { WHEN_MAX } from '../reminders/form';
import { listPages } from '../reminders/listPages';
import { answerPrivately, type PrivateAnswer } from '../reminders/privateAnswer';
import { REMINDER_TEXT_MAX } from '../reminders/reminders';
import { plainTime, setAnswer } from '../reminders/texts';
import { type Repeat, REPEATS, repeatSchema } from '../time';
import { suggestTimeZones } from '../time/zone';

/** The most values Discord takes for one option. */
const MOST_OFFERED = 25;

const REPEAT_NAMES: Readonly<Record<Repeat, string>> = {
  daily: 'Every day',
  weekdays: 'Every weekday, Monday to Friday',
  weekly: 'Every week',
  monthly: 'Every month',
};

/**
 * Offers values while someone types. Seyfert asks for them without running the middlewares, so what they may do is
 * checked here; who may not have reminders is offered nothing and gets no answer.
 */
async function offer(
  interaction: AutocompleteInteraction,
  find: (typed: string, userId: string) => Promise<{ name: string; value: string }[]>,
): Promise<void> {
  const { user, member, client } = interaction;
  if (!client.services.access.can(actorOf({ author: user, member }), 'reminders')) return;
  await interaction.respond(await find(interaction.getInput(), user.id));
}

const meOptions = {
  when: createStringOption({
    description: 'Such as 20m, tomorrow 9:00, friday 18:30 or 2026-12-31 23:00',
    required: true,
    max_length: WHEN_MAX,
    autocomplete: (interaction: AutocompleteInteraction): Promise<void> =>
      offer(interaction, async (typed: string, userId: string): Promise<{ name: string; value: string }[]> => {
        if (typed.length > WHEN_MAX) return [];
        const name = await interaction.client.services.reminders.preview(userId, typed);
        // The value stays what they typed, so that it is read again when they send it.
        return name === undefined ? [] : [{ name, value: typed }];
      }),
  }),
  what: createStringOption({ description: 'What to remind you of', required: true, max_length: REMINDER_TEXT_MAX }),
  repeat: createStringOption({
    description: 'How often it comes again, at the same time of day',
    choices: REPEATS.map((value: Repeat): { name: string; value: Repeat } => ({ name: REPEAT_NAMES[value], value })),
  }),
  private: createBooleanOption({ description: 'Remind you in a direct message instead of here' }),
};

const meSchema = z.object({
  when: z.string(),
  what: z.string(),
  repeat: repeatSchema.or(z.literal('none')).default('none'),
  private: z.boolean().default(false),
});

const zoneOptions = {
  zone: createStringOption({
    description: 'A city or a time zone, such as Berlin, America/New_York or UTC+2',
    required: true,
    max_length: WHEN_MAX,
    autocomplete: (interaction: AutocompleteInteraction): Promise<void> =>
      offer(interaction, (typed: string): Promise<{ name: string; value: string }[]> =>
        Promise.resolve(
          suggestTimeZones(typed, MOST_OFFERED).map((zone: string): { name: string; value: string } => ({
            name: zone,
            value: zone,
          })),
        ),
      ),
  }),
};

const zoneSchema = z.object({ zone: z.string() });

/** Reads options that Discord has checked already, so that only a request it did not make can fail here. */
function read<Output>(schema: z.ZodType<Output>, options: unknown): Output {
  const { success, data } = schema.safeParse(options);
  if (!success) throw new Refusal('I could not read that command. Please pick it from the list and try again.');
  return data;
}

@Declare({ name: 'me', description: 'Remind you of something' })
@Options(meOptions)
class RemindMeOf extends SubCommand {
  override async run(ctx: CommandContext<typeof meOptions>): Promise<void> {
    const { guildId, channelId, author, client } = ctx;
    if (!guildId) return;
    await answerPrivately(ctx, async (): Promise<PrivateAnswer[]> => {
      const { when, what, repeat, private: alone } = read(meSchema, ctx.options);
      const set = await client.services.reminders.set({
        userId: author.id,
        guildId,
        channelId,
        messageId: null,
        when,
        text: what,
        repeat,
        private: alone,
      });
      return [{ content: setAnswer(set) }];
    });
  }
}

@Declare({ name: 'list', description: 'See your reminders and remove some' })
class ListReminders extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    await answerPrivately(ctx, async (): Promise<PrivateAnswer[]> =>
      listPages(await ctx.client.services.reminders.list(ctx.author.id)),
    );
  }
}

@Declare({ name: 'zone', description: 'Tell me your time zone, so that I get your times right' })
@Options(zoneOptions)
class RemindZone extends SubCommand {
  override async run(ctx: CommandContext<typeof zoneOptions>): Promise<void> {
    const { people, now } = ctx.client.services;
    await answerPrivately(ctx, async (): Promise<PrivateAnswer[]> => {
      const { zone } = read(zoneSchema, ctx.options);
      const kept = await people.setTimeZone(ctx.author.id, zone);
      return [
        {
          content: `Your time zone is ${kept} now. It is ${plainTime(now(), kept)} there.\n-# Reminders you have set already stay as they are.`,
        },
      ];
    });
  }
}

@Declare({
  name: 'remind',
  description: 'Have me remind you of something',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([RemindMeOf, ListReminders, RemindZone])
@Middlewares(['needsReminders'])
/** `/remind`: everyone who may have reminders sets, lists and removes their own, and says where they live. */
export default class RemindCommand extends Command {}
