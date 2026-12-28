import { Command, SubCommand } from 'seyfert';
import { afterEach, describe, expect, test } from 'vitest';
import { PERMISSION_TEXTS, permissionsOf } from '../../src/access';
import { type Topic, TOPIC_IDS, type TopicId, topicIdSchema, TOPICS, topicsFor, type Use } from '../../src/help';
import { Shell } from '../../src/malachite/shell';
import { GRANTABLE_LEVELS, type Permission, PERMISSIONS } from '../../src/models/accessEntry';
import { ALICE, OWNER, setup, type SetupOptions, type TestWorld } from '../fakeDiscord';
import { fakeCli } from '../fakeCli';
import { fakeMalachite } from '../fakeMalachite';

/** What the bot registers: its name in full, and the middleware that says what it takes. */
interface Startable {
  name: string;
  rule: string | undefined;
}

/** The middleware of what a topic takes. */
const RULES: Readonly<Record<Topic['takes'], string>> = {
  chat: 'needsChat',
  web: 'needsWeb',
  files: 'needsFiles',
  reminders: 'needsReminders',
  knowledge: 'needsKnowledge',
  status: 'needsStatus',
  agents: 'needsAgents',
  owner: 'ownerOnly',
};

/** The two parts that anyone may use, so also whoever may chat. */
const OPEN = ['profile view', 'profile delete'];

const ruleIn = (middlewares: readonly string[] = []): string | undefined =>
  middlewares.find((name) => Object.values(RULES).includes(name));

/** Every command, part of a command and entry of a menu that the running bot has. */
const startables = (world: TestWorld): Startable[] =>
  world.client.commands.values.flatMap((command): Startable[] => {
    const own = ruleIn(command.middlewares);
    const parts = command instanceof Command ? (command.options ?? []).filter((one) => one instanceof SubCommand) : [];
    if (!parts.length) return [{ name: command.name, rule: own }];
    return parts.map((part) => ({ name: `${command.name} ${part.name}`, rule: own ?? ruleIn(part.middlewares) }));
  });

const usesOf = ({ commands, onMessages = [], onPeople = [] }: Topic): Use[] => [...commands, ...onMessages, ...onPeople];
const namesOf = (topics: readonly Topic[]): string[] => topics.flatMap(usesOf).map(({ name }) => name);

let world: TestWorld;
afterEach(() => world.close());

/** A bot with everything switched on. */
const start = async (options: SetupOptions = {}): Promise<void> => {
  const all: SetupOptions = {
    allowed: [],
    webSearch: true,
    malachite: fakeMalachite().client,
    cli: fakeCli().cli,
    shell: new Shell({ env: {}, profilePath: 'bash_profile' }),
  };
  world = await setup({ ...all, ...options });
};

const shownTo = (user: typeof ALICE): Topic[] => topicsFor(world.services, { id: user.id, roleIds: [] });

describe('the topics of /help', () => {
  test('name everything one can start, each in exactly one of them, and nothing that does not exist', async () => {
    await start();
    const registered = startables(world).map(({ name }) => name);

    expect(registered).toEqual(expect.arrayContaining(['help', 'remind me', 'Remind me', 'Manage access']));
    expect(namesOf(TOPICS).sort()).toEqual(registered.sort());
  });

  test('name commands, entries on messages and entries on people as what they are', async () => {
    await start();
    const ofType = (type: number): string[] =>
      world.client.commands.values.filter((command) => command.type === type).map(({ name }) => name).sort();
    const named = (pick: (topic: Topic) => readonly Use[] | undefined): string[] =>
      [...new Set(TOPICS.flatMap((topic) => pick(topic) ?? []).map(({ name }) => name))].sort();

    expect([...new Set(named(({ commands }) => commands).map((name) => name.split(' ')[0]))]).toEqual(ofType(1));
    expect(named(({ onPeople }) => onPeople)).toEqual(ofType(2));
    expect(named(({ onMessages }) => onMessages)).toEqual(ofType(3));
  });

  test('take what each of their commands and entries takes', async () => {
    await start();
    const rules = new Map(startables(world).map(({ name, rule }) => [name, rule]));

    for (const topic of TOPICS) {
      for (const { name } of usesOf(topic)) {
        expect(rules.get(name) ?? (OPEN.includes(name) ? RULES.chat : undefined), name).toBe(RULES[topic.takes]);
      }
    }
  });

  test('come in the order of their ids, each once', async () => {
    await start();

    expect(TOPICS.map(({ id }) => id)).toEqual([...TOPIC_IDS]);
    expect(topicIdSchema.safeParse('everything').success).toBe(false);
  });

  test('have two or three examples, and one emoji that no other has', async () => {
    await start();

    for (const { id, emoji, examples } of TOPICS) {
      expect([2, 3], id).toContain(examples.length);
      expect(emoji, id).toMatch(/^\p{RGI_Emoji}$/v);
    }
    expect(new Set(TOPICS.map(({ emoji }) => emoji)).size).toBe(TOPICS.length);
  });

  test('name in their examples only commands of their own, with options these have', async () => {
    await start();
    const typed = TOPICS.flatMap((topic) =>
      topic.examples.flatMap((example) => (example.startsWith('/') ? [{ topic, example: example.slice(1) }] : [])),
    );

    expect(typed.length).toBeGreaterThan(0);
    for (const { topic, example } of typed) {
      const { name = '' } =
        topic.commands.find((use) => example === use.name || example.startsWith(`${use.name} `)) ?? {};
      expect(name, example).not.toBe('');
      const [base, part] = name.split(' ');
      const command = world.client.commands.values.find((one) => one.name === base);
      const options = command instanceof Command ? (command.options ?? []) : [];
      const ofPart = options.flatMap((one) => (one.name === part && 'options' in one ? (one.options ?? []) : []));
      const found = part === undefined ? options : ofPart;
      const given = [...example.slice(name.length).matchAll(/ (\w+):/g)].map(([, option]) => option);
      expect(found.map((option) => option.name), example).toEqual(expect.arrayContaining(given));
    }
  });
});

describe('who is shown which topics', () => {
  /** The rules somebody passes who may do this. */
  const mayStart = (permissions: ReadonlySet<Permission>, isOwner: boolean): string[] =>
    startables(world)
      .filter(({ name, rule }) =>
        rule === 'ownerOnly'
          ? isOwner
          : OPEN.includes(name) || PERMISSIONS.some((one) => RULES[one] === rule && permissions.has(one)),
      )
      .map(({ name }) => name)
      .sort();

  /** Those with commands are told by these; those one only asks for in the chat, by the permission. */
  const expectShown = (user: typeof ALICE, permissions: ReadonlySet<Permission>, isOwner: boolean): void => {
    const shown = shownTo(user);
    expect(namesOf(shown).sort()).toEqual(mayStart(permissions, isOwner));
    const ids = shown.map(({ id }) => id);
    expect(ids).toContain('finding');
    expect(ids.includes('web')).toBe(permissions.has('web'));
    expect(ids.includes('files')).toBe(permissions.has('files'));
  };

  test('is, for the owner, everything', async () => {
    await start();

    expect(shownTo(OWNER)).toEqual(TOPICS);
    expectShown(OWNER, new Set(PERMISSIONS), true);
  });

  test.each(GRANTABLE_LEVELS)('is, for the level %s, exactly what that allows', async (level) => {
    await start();
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level });

    expectShown(ALICE, permissionsOf(level), false);
  });

  test.each(PERMISSIONS.map((permission) => [PERMISSION_TEXTS[permission].name, permission] as const))(
    'is, for somebody with %s alone, exactly what that allows',
    async (_, permission) => {
      await start();
      // Chat comes with every entry.
      const kept = new Set<Permission>(['chat', permission]);
      const ofMember = permissionsOf('member');
      await world.services.access.save(
        OWNER.id,
        { kind: 'user', id: ALICE.id },
        {
          level: 'member',
          granted: [...kept].filter((one) => !ofMember.has(one)),
          withheld: [...ofMember].filter((one) => !kept.has(one)),
        },
      );

      expectShown(ALICE, kept, false);
    },
  );

  test('is nothing for somebody who may not use the bot', async () => {
    await start();

    expect(shownTo(ALICE)).toEqual([]);
  });

  test.each<[string, SetupOptions, readonly TopicId[]]>([
    ['searching the web', { webSearch: false }, ['web']],
    ['Malachite', { malachite: undefined, cli: undefined }, ['agents', 'work', 'agent-channels', 'malachite']],
    ['its agents, where there is only a command line', { malachite: undefined }, ['agents', 'work', 'agent-channels']],
    ['its command line, where there are only agents', { cli: undefined }, ['malachite']],
    ['the computer', { shell: undefined }, ['computer']],
  ])('leaves out %s when that is not there, also for the owner', async (_, options, missing) => {
    await start(options);

    expect(shownTo(OWNER).map(({ id }) => id)).toEqual(TOPIC_IDS.filter((id) => !missing.includes(id)));
  });
});
