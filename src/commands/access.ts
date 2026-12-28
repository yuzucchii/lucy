import {
  Command,
  type CommandContext,
  createIntegerOption,
  createMentionableOption,
  createStringOption,
  createUserOption,
  Declare,
  Embed,
  GuildRole,
  Middlewares,
  Options,
  SubCommand,
} from 'seyfert';
import { z } from 'zod';
import { type AccessSubject, mentionOf } from '../access';
import { listPage, logPage } from '../components/accessPages';
import {
  type AccessAnswer,
  type AccessContext,
  answerOrExplain,
  answerWith,
  changeAndShow,
  lookUp,
  panelOf,
  subjectOf,
  viewOf,
} from '../discord/accessPanel';
import {
  type AccessView,
  decidedBy,
  DURATION_TEXTS,
  type Duration,
  DURATIONS,
  durationSchema,
  endOf,
  endText,
  questionsLine,
  reasonLines,
  removedText,
} from '../discord/accessTexts';
import { type AccessEntry, grantableLevelSchema, type SubjectKind } from '../models/accessEntry';
import { Refusal } from '../refusal';

/** The most questions a day that can be typed: more than anybody asks. */
const MOST_QUESTIONS = 1000;

const idSchema = z.string('Nobody was given.').regex(/^\d{17,20}$/, 'Discord has nobody and no role of that id.');

const addSchema = z.object({
  level: grantableLevelSchema,
  duration: durationSchema.default('always'),
  dailyQuestions: z.int().min(1).max(MOST_QUESTIONS, `A daily limit is from 1 to ${MOST_QUESTIONS}.`).nullable().default(null),
});

/** The choices of the option `for`. */
const durationChoices = DURATIONS.map((value: Duration): { name: string; value: string } => ({
  name: DURATION_TEXTS[value].name,
  value,
}));

const addOptions = {
  who: createMentionableOption({ description: 'A person, or a role for everyone who has it', required: true }),
  level: createStringOption({
    description: 'What they may do',
    required: true,
    choices: [
      { name: 'member: chat, web search, files, reminders', value: 'member' },
      { name: 'admin: also what I know about the server, and Malachite agents', value: 'admin' },
    ] as const,
  }),
  for: createStringOption({ description: 'How long; always when left out', choices: durationChoices }),
  questions: createIntegerOption({
    description: 'The most questions a day; no limit when left out',
    min_value: 1,
    max_value: MOST_QUESTIONS,
  }),
};

const whoOptions = { who: createMentionableOption({ description: 'A person or a role', required: true }) };

const personOptions = { who: createUserOption({ description: 'A person', required: true }) };

const blockOptions = {
  who: createUserOption({ description: 'A person', required: true }),
  for: createStringOption({ description: 'How long; always when left out', choices: durationChoices }),
};

function checked<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new Refusal(result.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
}

/** Whom a command names. Discord knows them: it has filled in the option with them. */
function namedBy(ctx: AccessContext, who: { id: string }): AccessSubject {
  const kind: SubjectKind = who instanceof GuildRole ? 'role' : 'user';
  return subjectOf(ctx, kind, checked(idSchema, who.id));
}

@Declare({ name: 'add', description: 'Let a person or a role use the bot, in place of what they had' })
@Options(addOptions)
class AddAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof addOptions>): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const { who, level: typedLevel, for: typedDuration, questions } = ctx.options;
      const input = { level: typedLevel, duration: typedDuration, dailyQuestions: questions };
      const { level, duration, dailyQuestions } = checked(addSchema, input);
      const subject = namedBy(ctx, who);
      if (subject.kind === 'role' && level === 'admin') {
        throw new Refusal(
          'A role can only make members: whoever may hand out roles in Discord could otherwise make admins. Add the person as an admin instead.',
        );
      }
      const expiresAt = endOf(duration, ctx.client.services.now());
      await changeAndShow(ctx, subject, () => ({ level, dailyQuestions, expiresAt }));
    });
  }
}

@Declare({ name: 'edit', description: 'See and change what a person or a role may do' })
@Options(whoOptions)
class EditAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof whoOptions>): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const view = await viewOf(ctx, await lookUp(ctx, namedBy(ctx, ctx.options.who)));
      await answerWith(ctx, { ...panelOf(view), content: '' });
    });
  }
}

@Declare({ name: 'remove', description: 'Remove the entry of a person or a role, a block included' })
@Options(whoOptions)
class RemoveAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof whoOptions>): Promise<void> {
    const { access } = ctx.client.services;
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const isElsewhere = ({ guildId }: AccessEntry): boolean => guildId !== null && guildId !== ctx.guildId;
      const answer = (view: AccessView, before: AccessEntry | undefined): AccessAnswer => ({
        content: removedText(before, view, access.list(ctx.author.id).some(isElsewhere)),
      });
      await changeAndShow(ctx, namedBy(ctx, ctx.options.who), () => 'remove', answer);
    });
  }
}

@Declare({ name: 'block', description: 'Keep a person out, whatever roles they have' })
@Options(blockOptions)
class BlockAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof blockOptions>): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const duration = checked(durationSchema.default('always'), ctx.options.for);
      const subject = namedBy(ctx, ctx.options.who);
      const expiresAt = endOf(duration, ctx.client.services.now());
      await changeAndShow(ctx, subject, () => ({ level: 'blocked', expiresAt }));
    });
  }
}

@Declare({ name: 'list', description: 'Who may use the bot, and who is blocked' })
class ListAccess extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => answerWith(ctx, await listPage(ctx, 0)));
  }
}

@Declare({ name: 'check', description: 'Why a person may or may not do each thing' })
@Options(personOptions)
class CheckAccess extends SubCommand {
  override async run(ctx: CommandContext<typeof personOptions>): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const view = await viewOf(ctx, await lookUp(ctx, namedBy(ctx, ctx.options.who)));
      const { subject, name, entry, standing, usedToday } = view;
      const embed = new Embed()
        .setTitle('What they may do, and why')
        .setDescription(`${mentionOf(subject)}\n${reasonLines(view)}`)
        .addFields(
          { name: 'What decides', value: decidedBy(view) },
          { name: 'Questions a day', value: questionsLine(standing, usedToday) },
        );
      const lasting = entry ?? standing;
      if (lasting) embed.addFields({ name: 'How long', value: endText(lasting.expiresAt) });
      if (name) embed.setAuthor({ name });
      await answerWith(ctx, { content: '', embeds: [embed] });
    });
  }
}

@Declare({ name: 'log', description: 'Who was given what, and what was done on your computer from Discord' })
class AccessLog extends SubCommand {
  override async run(ctx: CommandContext): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => answerWith(ctx, await logPage(ctx, 0)));
  }
}

@Declare({
  name: 'access',
  description: 'Owner only: who may use the bot, and for what',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options([AddAccess, EditAccess, RemoveAccess, BlockAccess, ListAccess, CheckAccess, AccessLog])
@Middlewares(['ownerOnly'])
/** `/access`: the owner decides who may use the bot, and how far. */
export default class AccessCommand extends Command {}
