import type {
  ApiChannel,
  ApiMessage,
  ApiUser,
  AutocompleteResult,
  Dispatcher,
  DispatchResult,
  InspectedMessage,
  ModalFields,
  OptionInputBag,
  VisibleMessage,
} from '@slipher/testing';
import type { FakeServer } from './fakeServer';
import { readShown, type ShownButton, type ShownMessage, type ShownSelect } from './shownMessage';
import type { UnderWay } from './underWay';

/** Where someone does something, and with what roles. */
export interface PersonOptions {
  /** The ids of the roles they have; those they have in the server when absent. */
  roles?: readonly string[];
  /** The channel; the general one when absent. In that for direct messages with them they have no roles. */
  channelId?: string;
}

/** How something on a message is used. */
export interface InputOptions {
  /** The message it is on; the latest one they can see that has it when absent. */
  messageId?: string;
  /**
   * Whether it is sent although nobody could: what is used is on no message they can see, or it is switched off. Discord
   * passes such things on, so the bot has to stand them.
   */
  forged?: boolean;
}

/** Something the bot offers while a person types a value for an option. */
export type Choice = NonNullable<AutocompleteResult['choices']>[number];

/** What one person can do, in one channel. Each gives what the bot answered, once it is done with it. */
export interface Person {
  /**
   * Runs a slash command.
   *
   * @param command Its name, with those of its group and its part, such as `access add`.
   * @param options The values of its options. Users, roles, channels and files are given as the objects they are.
   * @returns What the bot did.
   */
  run: (command: string, options?: OptionInputBag) => Promise<DispatchResult>;
  /**
   * Presses a button.
   *
   * @param button What is written on it, or its custom id.
   * @param options Which message it is on, or that it is forged.
   * @returns What the bot did.
   */
  press: (button: string, options?: InputOptions) => Promise<DispatchResult>;
  /**
   * Chooses in a select menu.
   *
   * @param select What is written in it, or its custom id.
   * @param values The values, or the ids of the people, roles or channels.
   * @param options Which message it is on, or that it is forged.
   * @returns What the bot did.
   */
  choose: (select: string, values: string | readonly string[], options?: InputOptions) => Promise<DispatchResult>;
  /**
   * Sends a form the bot has opened for them.
   *
   * @param form Its custom id.
   * @param fields What is in its fields, by their custom ids: a text, the values chosen in a menu, or people, roles and
   *   channels as `modalSelect` of `@slipher/testing` gives them.
   * @param options That it is forged: the bot has not opened it for them.
   * @returns What the bot did.
   */
  send: (form: string, fields: ModalFields, options?: Pick<InputOptions, 'forged'>) => Promise<DispatchResult>;
  /**
   * Uses an entry of the menu of a message or of a person.
   *
   * @param menu Its name.
   * @param target The id of the message, which has to be one they can see in the channel, or the person.
   * @param options That it is forged: they cannot see the message.
   * @returns What the bot did.
   */
  use: (menu: string, target: string | ApiUser, options?: Pick<InputOptions, 'forged'>) => Promise<DispatchResult>;
  /**
   * Types into an option that offers values.
   *
   * @param command The command, as for {@link Person.run}.
   * @param option The option.
   * @param text What they have typed so far.
   * @param options The values of the other options.
   * @returns What is offered.
   */
  complete: (command: string, option: string, text: string, options?: OptionInputBag) => Promise<Choice[]>;
  /**
   * Looks at the channel.
   *
   * @returns All messages they can see there as they stand now, the bot's answers to them alone included.
   */
  sees: () => ShownMessage[];
}

/** A command's name, taken apart as Discord sends it. */
function route(command: string): { name: string; group?: string; subcommand?: string } {
  const [name = '', ...parts] = command.split(' ');
  if (parts.length > 2) throw new Error(`/${command} has more parts than a command can have.`);
  const [group, subcommand] = parts.length === 2 ? parts : [undefined, parts[0]];
  return { name, group, subcommand };
}

/** The latest message on which `find` finds something, and what. */
function latestWith<T>(
  messages: readonly ShownMessage[],
  messageId: string | undefined,
  find: (message: ShownMessage) => T | undefined,
): { source: string; found: T } | undefined {
  for (const message of messages.toReversed()) {
    const found = messageId === undefined || message.id === messageId ? find(message) : undefined;
    if (found) return { source: message.id, found };
  }
  return undefined;
}

/**
 * Lets a person use the bot that runs on a server.
 *
 * @param server The server.
 * @param underWay Where what they do is noted until the bot is done with it.
 * @param user The person.
 * @param options Where, and with what roles.
 * @returns What they can do.
 */
export function person(
  server: FakeServer,
  underWay: UnderWay,
  user: ApiUser,
  options: PersonOptions = {},
): Person {
  const { channelId = server.general.id } = options;
  const isDirect = (channel: ApiChannel): boolean => channel.guild_id === undefined;

  /** Their ways to act, with what is true of them at that moment. Nothing they do waits for what they did before. */
  const actor = (): Dispatcher => {
    const channel = server.channel(channelId);
    const roles = options.roles ?? server.rolesOf(user.id);
    return server.running().actor({
      user,
      channel,
      guildId: isDirect(channel) ? null : server.guild.id,
      memberRoles: isDirect(channel) ? [] : roles.map((id: string): { id: string } => ({ id })),
      session: false,
    });
  };

  const sees = (): ShownMessage[] => {
    const { messages } = isDirect(server.channel(channelId))
      ? server.running().inspectChannel(channelId)
      : server.running().conversation({ userId: user.id, channelId });
    return messages
      .filter((message: VisibleMessage | InspectedMessage): boolean => !('deleted' in message && message.deleted))
      .map(({ payload }: VisibleMessage): ShownMessage => readShown(payload));
  };

  /** Where something is that they use: its custom id, and the message it is on. */
  const locate = (
    name: string,
    { messageId, forged = false }: InputOptions,
    parts: (message: ShownMessage) => readonly (ShownButton | ShownSelect)[],
  ): { customId: string; source: { source?: string; allowSyntheticSource?: boolean; allowTamperedInput?: boolean } } => {
    const at = latestWith(sees(), messageId, (message: ShownMessage): string | undefined => {
      const isNamed = (part: ShownButton | ShownSelect): boolean =>
        part.customId === name || ('label' in part ? part.label : part.placeholder) === name;
      return parts(message).find(isNamed)?.customId;
    });
    if (at) return { customId: at.found, source: { source: at.source, allowTamperedInput: forged } };
    if (forged) return { customId: name, source: { allowSyntheticSource: true } };
    throw new Error(`${user.username} sees nothing called "${name}" to use in channel ${channelId}.`);
  };

  /** The message whose menu they use. */
  const targetOf = (messageId: string, forged: boolean): ApiMessage => {
    if (!forged && !sees().some(({ id }: ShownMessage): boolean => id === messageId)) {
      throw new Error(`${user.username} sees no message ${messageId} in channel ${channelId}.`);
    }
    return server.message(messageId);
  };

  /** Notes something they do until the bot is done with it. */
  const doing = (what: string, work: () => Promise<DispatchResult>): Promise<DispatchResult> =>
    underWay.add(`${what} of ${user.username}`, work());

  return {
    run: (command: string, values?: OptionInputBag): Promise<DispatchResult> =>
      doing(`/${command}`, async () => actor().slash({ ...route(command), options: values })),
    press: (button: string, input: InputOptions = {}): Promise<DispatchResult> =>
      doing(`the button "${button}"`, async () => {
        const { customId, source } = locate(button, input, (message: ShownMessage) => message.buttons);
        return actor().clickButton(customId, source);
      }),
    choose: (
      select: string,
      values: string | readonly string[],
      input: InputOptions = {},
    ): Promise<DispatchResult> =>
      doing(`the menu "${select}"`, async () => {
        const { customId, source } = locate(select, input, (message: ShownMessage) => message.selects);
        return actor().selectMenu(customId, typeof values === 'string' ? [values] : [...values], source);
      }),
    send: (
      form: string,
      fields: ModalFields,
      { forged = false }: Pick<InputOptions, 'forged'> = {},
    ): Promise<DispatchResult> =>
      doing(`the form "${form}"`, async () =>
        actor().submitModal(form, fields, forged ? { allowSyntheticSource: true } : {}),
      ),
    // Whether the target is a member the mock knows by itself, as Discord does.
    use: (
      menu: string,
      target: string | ApiUser,
      { forged = false }: Pick<InputOptions, 'forged'> = {},
    ): Promise<DispatchResult> =>
      doing(`"${menu}"`, async () =>
        typeof target === 'string'
          ? actor().messageMenu({ name: menu, target: targetOf(target, forged) })
          : actor().userMenu({ name: menu, target }),
      ),
    complete: async (command: string, option: string, text: string, values?: OptionInputBag): Promise<Choice[]> => {
      const { choices = [] } = await actor().autocomplete({
        ...route(command),
        focused: option,
        value: text,
        options: values,
      });
      return choices;
    },
    sees,
  };
}
