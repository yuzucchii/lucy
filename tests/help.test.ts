import { MessageFlags } from 'seyfert';
import { afterEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { chosenPage, HELP_ALL, HELP_MENU, overviewPage, TOPICS } from '../src/help';
import { Shell } from '../src/malachite/shell';
import {
  ALICE,
  BOB,
  OWNER,
  type Person,
  setup,
  type SetupOptions,
  type ShownMessage,
  STRANGER,
  type TestWorld,
} from './fakeDiscord';
import { fakeCli } from './fakeCli';
import { fakeMalachite } from './fakeMalachite';
import { fakeAgent } from './fakeReplyAgent';

/** What Discord takes at most: of a text, of a menu, and of each part of an entry in it. */
const LIMITS = { content: 2000, options: 25, label: 100, description: 100 };

const COMMANDS = /\/applications\/[^/]+\/guilds\/\d+\/commands$/;

const menuSchema = z.object({
  components: z.array(
    z.object({ options: z.array(z.object({ label: z.string(), value: z.string(), description: z.string() })).optional() }),
  ),
});

let world: TestWorld;
afterEach(() => world.close());

/** A bot with everything switched on, unless a test says otherwise. */
const start = async (options: SetupOptions = {}): Promise<void> => {
  world = await setup({
    webSearch: true,
    transcribe: () => Promise.reject(new Error('Nobody speaks here.')),
    malachite: fakeMalachite().client,
    cli: fakeCli().cli,
    shell: new Shell({ env: {}, profilePath: 'bash_profile' }),
    ...options,
  });
};

/** Has Discord take the commands and give each an id: the longest there can be. */
const register = async (): Promise<void> => {
  world.bot.rest.intercept('PUT', COMMANDS, (pending) =>
    z
      .array(z.looseObject({ name: z.string(), type: z.number() }))
      .parse(pending.body)
      .map((command, i) => ({ ...command, id: String(18_000_000_000_000_000_000n + BigInt(i)) })),
  );
  await world.bot.emit('RAW_GUILD_CREATE', {
    id: world.guild.id,
    name: 'Home',
    joined_at: '2026-01-01T00:00:00.000Z',
    channels: [],
    roles: [],
  });
};

/** The page somebody has before them. */
const page = (someone: Person): ShownMessage => {
  const shown = someone.sees().at(-1);
  if (!shown) throw new Error('They see nothing.');
  return shown;
};
const titles = (someone: Person): string[] => (page(someone).selects[0]?.options ?? []).map(({ label }) => label);

describe('/help', () => {
  test('shows a member what they may use, to them alone, and says nothing of the rest', async () => {
    await start();
    const alice = world.as(ALICE);

    expect((await alice.run('help')).ephemeral).toBe(true);

    expect(page(alice).content.split('\n')).toEqual([
      '## What I can do for you',
      '💬 **Asking me**: Ask me anything. I know what was said in the channels you can read.',
      '📎 **Pictures and files**: Send something along with your question, and I look at it.',
      '🔎 **Finding what was said**: I look through the messages you can read, even if you forgot the exact words.',
      '🌐 **Looking things up on the web**: I look up what is new or what I am not sure of, and name my sources.',
      '⏰ **Reminders**: Tell me what to remind you of and when, and I ping you then.',
      '📰 **Catching up**: I sum up what you missed, and explain or translate a message. Only you see it.',
      '📌 **What I know about this server**: I answer from the notes that people here have saved for everyone.',
      '👤 **Your data**: See what I keep about you and delete it, and see how much you have asked.',
      '-# Choose a topic for examples and commands.',
    ]);
    expect(page(alice).selects.map(({ customId }) => customId)).toEqual([HELP_MENU]);
    expect(titles(alice)).toHaveLength(8);
    expect(page(alice).buttons).toEqual([]);
    expect(world.shown(world.general.id)).toEqual([]);
  });

  test('shows a topic in the same message, with commands one can click, and goes back', async () => {
    await start();
    await register();
    const alice = world.as(ALICE);
    await alice.run('help');
    const { id, content: before } = page(alice);

    await alice.choose(HELP_MENU, 'reminders');

    const shown = page(alice);
    expect(shown.id).toBe(id);
    expect(shown.flags & MessageFlags.Ephemeral).toBeTruthy();
    expect(shown.content.replaceAll(/:\d{20}>/g, ':ID>').split('\n')).toEqual([
      '## ⏰ Reminders',
      'Tell me what to remind you of and when, and I ping you then.',
      '> Remind me tomorrow at 9 to call mum.',
      '> Remind me in 20 minutes to look at the oven.',
      '> Which reminders do I have?',
      '- </remind me:ID> sets one, also one that comes every day, week or month.',
      '- </remind list:ID> shows yours and removes those you pick.',
      '- </remind zone:ID> tells me where you live, so that 9:00 is your 9:00.',
      '- **Remind me** brings that message back to you later.',
      '-# In the menu of a message: right-click, or hold it on the phone, then **Apps**.',
    ]);
    // From one topic to the next, without going back first.
    await alice.choose(HELP_MENU, 'web');
    expect(page(alice).content).toMatch(/^## 🌐 .*\nJust write to me, or use <\/ask:\d{20}>\.$/s);

    await alice.press('All topics');

    expect(page(alice)).toMatchObject({ id, content: before, buttons: [] });
  });

  test('shows commands by their plain names while their ids are not known', async () => {
    await start();
    const alice = world.as(ALICE);
    await alice.run('help');

    await alice.choose(HELP_MENU, 'your-data');

    expect(page(alice).content).toContain('- /profile view shows what I keep about you.');
  });

  test('gives no answer at all to somebody who may not use the bot, whatever they send', async () => {
    await start();
    const stranger = world.as(STRANGER);

    const tries = [
      await stranger.run('help'),
      await stranger.choose(HELP_MENU, 'asking', { forged: true }),
      await stranger.press(HELP_ALL, { forged: true }),
    ];

    for (const { messages, content, deferred, deferredUpdate } of tries) {
      expect({ messages, content }).toEqual({ messages: [], content: undefined });
      expect(deferred || deferredUpdate).toBe(false);
    }
  });
});

describe('the menu of topics', () => {
  test('works after a restart, on a page from before', async () => {
    await start();
    const alice = world.as(ALICE);
    await alice.run('help');
    const { id } = page(alice);
    await world.restart();

    // The mock forgets who saw what when the bot starts anew; Discord does not, and sends the choice as before.
    const chosen = await alice.choose(HELP_MENU, 'finding', { messageId: id, forged: true });
    expect(chosen.content).toContain('## 🔎 Finding what was said');

    expect((await alice.press(HELP_ALL, { forged: true })).content).toContain('## What I can do for you');
  });

  test('goes by what somebody may do when they choose', async () => {
    await start({ allowed: [[BOB, 'admin']] });
    const bob = world.as(BOB);
    await bob.run('help');
    expect(titles(bob)).toContain('Giving work to agents');
    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member' });

    await bob.choose(HELP_MENU, 'work');

    expect(page(bob).content).toMatch(/^That takes the permission "Agents"\. .*\n## What I can do for you\n/);
    expect(page(bob).content).not.toContain('/spawn');
    expect(titles(bob)).not.toContain('Giving work to agents');

    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin' });
    await bob.run('help');
    await bob.choose(HELP_MENU, 'work');
    expect(page(bob).content).toContain('/spawn');
  });

  test('goes by the roles somebody has at that moment', async () => {
    await start({ allowed: [] });
    const subject = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
    await world.services.access.save(OWNER.id, subject, { level: 'member', withheld: ['web'] });
    const bob = world.as(BOB, { roles: [world.staffRole.id] });

    await bob.run('help');

    expect(titles(bob)).toContain('Reminders');
    expect(titles(bob)).not.toContain('Looking things up on the web');
    expect((await world.as(BOB, { roles: [] }).choose(HELP_MENU, 'asking', { forged: true })).messages).toEqual([]);
  });

  test('stands under a topic with the same topics as before, and none of somebody who may do more', async () => {
    await start();
    const alice = world.as(ALICE);
    await alice.run('help');
    const all = titles(alice);

    await alice.choose(HELP_MENU, 'reminders');

    expect(titles(alice)).toEqual(all);
    expect(all).not.toContain('Who may use me');
  });

  test("does not show the owner's topics to an admin who asks for one", async () => {
    await start({ allowed: [[BOB, 'admin']] });

    const { content } = await world.as(BOB).choose(HELP_MENU, 'people', { forged: true });

    expect(content).toMatch(/^Only the owner of this bot may do that\.\n## What I can do for you/);
    expect(content).not.toContain('/access');
  });

  test.each([['no-such-topic'], ['']])('shows all topics when it sends one that there is not: "%s"', async (value) => {
    await start();

    const { content } = await world.as(ALICE).choose(HELP_MENU, value, { forged: true });

    expect(content).toMatch(/^I do not have that topic any more\..*\n## What I can do for you/);
  });

  test('says of a topic that it is switched off when it is by now', async () => {
    await start({ webSearch: false });

    const { content } = await world.as(ALICE).choose(HELP_MENU, 'web', { forged: true });

    expect(content).toMatch(/^That is switched off by now\.\n## What I can do for you/);
    expect(content).not.toContain('look up');
  });
});

describe('what is switched off', () => {
  /** Everything the owner can read in the help. */
  const everything = (): string => {
    const reader = { services: world.services, actor: { id: OWNER.id, roleIds: [] }, guildId: world.guild.id };
    return [overviewPage(reader), ...TOPICS.map(({ id }) => chosenPage([id], reader))]
      .map(({ content }) => content)
      .join('\n');
  };

  test('is not mentioned: voice messages, notes about people, Malachite and its approvals', async () => {
    await start({ transcribe: undefined, profilesOn: false, malachite: undefined, cli: undefined });

    expect(everything()).not.toMatch(/voice|I note what people|Malachite|agents?\b|approval|\/(?:mlc|push|spawn|agents)/i);
  });

  test('is mentioned once it is on', async () => {
    await start({ replyAgent: fakeAgent().options });

    const text = everything();
    for (const words of ['Voice messages work too', 'I note what people', '/mlc', '/spawn', '**Allow once**']) {
      expect(text).toContain(words);
    }
  });

  test('is told apart from what the Malachite agent of the owner does not do, which the others are not told', async () => {
    await start({ replyAgent: fakeAgent().options });
    const answerTo = async (user: typeof ALICE, topic: string): Promise<string | undefined> =>
      (await world.as(user).choose(HELP_MENU, topic, { forged: true })).content;

    expect(await answerTo(OWNER, 'web')).toContain('/ask with `quick:True` asks me.');
    expect(await answerTo(OWNER, 'asking')).toContain('It knows nothing of what others wrote. /ask with `quick:True` asks me.');
    // It opens files itself, so there is nothing to ask the model for instead.
    expect(await answerTo(OWNER, 'files')).toMatch(/looks at them itself\.$/);
    expect(await answerTo(OWNER, 'files')).not.toContain('quick:True');
    // It has a shell of its own, and a quick answer comes without the bot's.
    expect(await answerTo(OWNER, 'computer')).toMatch(/works on your computer itself\.$/);
    for (const topic of ['web', 'asking', 'files']) expect(await answerTo(ALICE, topic)).not.toContain('Malachite');
  });
});

describe('every page', () => {
  test('fits what Discord takes, for whoever may use the most and with the longest ids', async () => {
    await start({ replyAgent: fakeAgent().options });
    await register();
    const reader = { services: world.services, actor: { id: OWNER.id, roleIds: [] }, guildId: world.guild.id };
    // The longest thing said above all topics is a refusal, which only others can get.
    const { access } = world.services;
    const longest = access.refusal({ id: STRANGER.id, roleIds: [] }, 'reminders') ?? '';
    const pages = [overviewPage(reader, longest), ...TOPICS.map(({ id }) => chosenPage([id], reader))];

    expect(longest).not.toBe('');
    for (const { content, components } of pages) {
      expect(content.length, content).toBeLessThanOrEqual(LIMITS.content);
      const [menu] = menuSchema.parse(JSON.parse(JSON.stringify(components[0]))).components;
      const options = menu?.options ?? [];
      expect(options).toHaveLength(TOPICS.length);
      expect(options.length).toBeLessThanOrEqual(LIMITS.options);
      for (const { label, description } of options) {
        expect(label.length, label).toBeLessThanOrEqual(LIMITS.label);
        expect(description.length, description).toBeLessThanOrEqual(LIMITS.description);
      }
    }
  });
});
