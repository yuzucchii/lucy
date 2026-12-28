import {
  ActionRow,
  type Attachment,
  type AutocompleteInteraction,
  Button,
  ButtonStyle,
  Command,
  type CommandContext,
  createAttachmentOption,
  createStringOption,
  Declare,
  MentionableSelectMenu,
  MessageFlags,
  Middlewares,
  Options,
  StringSelectMenu,
  StringSelectOption,
} from 'seyfert';

const COLOURS = ['red', 'green', 'grey'] as const;

const options = {
  colour: createStringOption({
    description: 'A colour',
    autocomplete: async (interaction: AutocompleteInteraction): Promise<void> => {
      const typed = interaction.getInput();
      const offered = COLOURS.filter((colour: string): boolean => colour.startsWith(typed));
      await interaction.respond(offered.map((name: string): { name: string; value: string } => ({ name, value: name })));
    },
  }),
  file: createAttachmentOption({ description: 'A file' }),
};

@Declare({ name: 'panel', description: 'Shows a panel' })
@Options(options)
@Middlewares(['needsChat'])
/** `/panel`: a message in the channel with everything on it that people can use. */
export default class PanelCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once the panel is there and the person has been told so.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    const file: Attachment | undefined = ctx.options.file;
    await ctx.client.messages.write(ctx.channelId, {
      content: `Panel in ${ctx.options.colour ?? 'no colour'}`,
      components: [
        new ActionRow<Button>().setComponents([
          new Button().setCustomId('panel:count').setLabel('Count').setStyle(ButtonStyle.Primary),
          new Button().setCustomId('panel:write').setLabel('Write').setStyle(ButtonStyle.Secondary),
          new Button().setCustomId('panel:off').setLabel('Off').setStyle(ButtonStyle.Danger).setDisabled(true),
          new Button().setURL('https://example.com/help').setLabel('Help').setStyle(ButtonStyle.Link),
        ]),
        new ActionRow<StringSelectMenu>().setComponents([
          new StringSelectMenu()
            .setCustomId('panel:colour')
            .setPlaceholder('Choose a colour')
            .setOptions(COLOURS.map((name: string) => new StringSelectOption().setLabel(name).setValue(name))),
        ]),
        new ActionRow<MentionableSelectMenu>().setComponents([
          new MentionableSelectMenu().setCustomId('panel:who').setValuesLength({ min: 1, max: 2 }),
        ]),
      ],
    });
    await ctx.write({ content: file ? `With ${file.filename}.` : 'There it is.', flags: MessageFlags.Ephemeral });
  }
}
