import { describe, expect, test } from 'vitest';
import { inviteUrl } from '../../src/discord/invite';
import { handlersIn } from '../botHandlers';
import { ALICE, BOB, BOT, OWNER, STRANGER } from '../fakeServer';
import type { ShownMessage } from '../shownMessage';
import { heldAnswer } from './gateway';
import { MODEL_KEY, startWorld, type World } from './world';

/** What stands under an answer that was stopped. */
const STOPPED = '-# Stopped.';

/** Docker ends a program that takes longer to stop. */
const MOST_STOP_MS = 10_000;

/** Waits until the program is in its server and has told the owner about it. */
async function begin(world: World): Promise<void> {
  await world.until(() => world.direct(OWNER.id).length && world.discord.presence);
}

/** Has the owner let everybody with the staff role in, which Bob has. */
async function letStaffIn({ as, until, discord }: World): Promise<void> {
  const added = as(OWNER).run('access add', { who: discord.server.staffRole, level: 'member' });
  await until(() => JSON.stringify(added.answers()).includes(`<@&${discord.server.staffRole.id}>`));
}

/** Waits for a message of the program in the general channel that says something. */
function saying({ until, shown, discord }: World, content: string): Promise<ShownMessage> {
  return until(() => shown(discord.server.general.id).find((message: ShownMessage) => message.content === content));
}

test('it starts, says who it is, registers its commands and says nothing in any channel by itself', async () => {
  const world = await startWorld();
  const { program, discord, shown, direct } = world;
  await begin(world);
  await world.until(() => program.log().includes('Registered in server'));

  expect(await program.stop('SIGTERM')).toEqual({ code: 0, signal: null });

  // Now that it has ended nothing more can come.
  expect(program.log()).toContain('helper is connected to Discord.');
  expect(program.log()).toContain(`Invite it to a server: ${inviteUrl(BOT)}`);
  expect(program.log()).not.toMatch(/WARN|ERROR|FATAL/);
  expect(discord.commands).toHaveLength((await handlersIn('commands')).length);
  expect(discord.presence).toEqual({ status: 'online', activities: [{ type: 4, state: 'Ask me anything · /help' }] });
  expect(direct(OWNER.id).map(({ content }: ShownMessage) => content)).toEqual([expect.stringContaining('`/access add`')]);
  expect([ALICE, BOB, STRANGER].flatMap(({ id }) => direct(id))).toEqual([]);
  expect([...shown(discord.server.general.id), ...shown(discord.server.staff.id)]).toEqual([]);
});

test('whoever has a role that was let in gets an answer that grows, and nobody else gets a response', async () => {
  const world = await startWorld();
  const { discord, model, post, as, shown, edits, until } = world;
  await begin(world);
  await letStaffIn(world);
  const answer = heldAnswer();
  model.answer = () => answer;

  await post('Where is the wifi password?', { author: STRANGER, mention: true });
  const asked = as(STRANGER).run('ask', { question: 'Where is the wifi password?' });
  const question = await post('Where is the wifi password?', { author: BOB, mention: true });
  let written = '';
  for (const part of [
    `@everyone and <@${OWNER.id}> know: it is on the fridge,`,
    ' right below the calendar',
    ' and next to the shopping list',
    ', in green ink.',
  ]) {
    answer.write(part);
    written += part;
    await saying(world, written);
  }
  answer.end();

  const message = await until(() => shown(discord.server.general.id).find(({ buttons }) => !buttons.length));
  expect(message).toMatchObject({ content: written, replyTo: question });
  const versions = edits(message.id).map(({ content }: ShownMessage): string => content);
  expect(versions.length).toBeGreaterThan(3);
  versions.forEach((version: string, i: number) => expect(version.startsWith(versions[i - 1] ?? '')).toBe(true));
  expect(discord.messages.pings(message.id)).toEqual([BOB.id]);

  await until(() => asked.isGone());
  expect(asked.answers()).toEqual([]);
  expect(shown(discord.server.general.id)).toHaveLength(1);
  expect(model.requests.map(({ key }) => key)).toEqual([MODEL_KEY]);
});

test('whoever may ask and writes to it directly is told where it answers, and a stranger is told nothing', async () => {
  const world = await startWorld();
  const { discord, model, post, direct, until } = world;
  await begin(world);
  await letStaffIn(world);

  for (const author of [STRANGER, BOB]) {
    await post('Where is the wifi password?', { author, channelId: discord.server.directChannel(author.id) });
  }

  const told = await until(() => direct(BOB.id).at(0));
  expect(told.content).toContain('I answer in the server, not here. Mention me in a channel there');
  expect(direct(STRANGER.id)).toEqual([]);
  expect(model.requests).toEqual([]);
});

test('the Stop button under an answer ends it for whoever asked, and does nothing for a stranger', async () => {
  const world = await startWorld();
  const { model, post, as, until } = world;
  await begin(world);
  const answer = heldAnswer();
  model.answer = () => answer;
  await post('Tell me a long story.', { author: OWNER, mention: true });
  answer.write('Once upon a time there was a lighthouse');
  await saying(world, 'Once upon a time there was a lighthouse');
  answer.write(' at the end of the world');
  const { buttons } = await saying(world, 'Once upon a time there was a lighthouse at the end of the world');
  expect(buttons.map(({ label }) => label)).toEqual(['Stop']);

  const strangers = as(STRANGER).press('Stop');
  const owners = as(OWNER).press('Stop');

  await until(() => owners.isAnswered() && model.requests[0].closed);
  const stopped = await saying(world, `Once upon a time there was a lighthouse at the end of the world\n${STOPPED}`);
  expect(stopped.buttons).toEqual([]);
  expect(strangers.isAnswered()).toBe(false);
});

test('an answer that Discord has posted, though it said that it failed, stands there once', async () => {
  const world = await startWorld();
  const { program, discord, model, post, shown, until } = world;
  await begin(world);
  model.answer = () => 'Yes, for the whole week.';
  discord.lost = 1;

  await post('Is the lighthouse open?', { author: OWNER, mention: true });
  await until(() => discord.messages.givenBack);

  expect(await program.stop('SIGTERM')).toEqual({ code: 0, signal: null });
  expect(shown(discord.server.general.id)).toMatchObject([{ content: 'Yes, for the whole week.', buttons: [] }]);
});

test('stopped while it writes, it says so and ends; started again, it knows who may use it and answers once', async () => {
  const world = await startWorld();
  const { program, discord, model, post, shown, direct, until } = world;
  await begin(world);
  await letStaffIn(world);
  model.answer = () => {
    const answer = heldAnswer();
    answer.write('It all began when somebody moved the fridge');
    return answer;
  };
  await post('What happened to the fridge?', { author: BOB, mention: true });
  await saying(world, 'It all began when somebody moved the fridge');

  const before = performance.now();
  expect(await program.stop('SIGTERM')).toEqual({ code: 0, signal: null });
  expect(performance.now() - before).toBeLessThan(MOST_STOP_MS);
  const stopped = `It all began when somebody moved the fridge\n${STOPPED}`;
  expect(shown(discord.server.general.id)).toMatchObject([{ content: stopped, buttons: [] }]);
  expect(model.requests).toMatchObject([{ closed: true }]);

  model.answer = () => 'It is in the hall now.';
  program.restart();
  await until(() => program.log().includes('Already registered in server'));
  await post('And where is it now?', { author: STRANGER, mention: true });
  await post('And where is it now?', { author: BOB, mention: true });
  await saying(world, 'It is in the hall now.');

  expect(await program.stop('SIGINT')).toEqual({ code: 0, signal: null });
  expect(shown(discord.server.general.id).map(({ content }) => content)).toEqual([stopped, 'It is in the hall now.']);
  expect(model.requests).toHaveLength(2);
  expect(direct(OWNER.id)).toHaveLength(1);
});

describe('it does not start and says why', () => {
  test.each([
    {
      when: 'it has no token',
      options: { settings: { DISCORD_API_KEY: undefined } },
      why: 'DISCORD_API_KEY is not set. Put it in the .env file in the project root.',
    },
    {
      when: 'Discord refuses the token',
      options: { settings: { DISCORD_API_KEY: 'another.made-up.token' } },
      why: 'The bot did not start: Discord rejected the token. Check DISCORD_API_KEY in .env.',
    },
    {
      when: 'its application is public',
      options: { isPublic: true },
      why: 'The bot did not start: its Discord application is public, so anyone could add it to their server.',
    },
    {
      when: 'it cannot reach Discord',
      options: { isOffline: true },
      why: 'The bot did not start: it could not reach Discord (ECONNREFUSED). Check the internet connection, then start it again.',
    },
    {
      when: 'it does not understand a setting',
      options: { settings: { WEB_SEARCH: 'sometimes' } },
      why: 'WEB_SEARCH must be on or off.',
    },
  ])('when $when', async ({ options, why }) => {
    const { program, discord, until } = await startWorld(options);

    const ending = await until(() => program.ending());

    expect(ending).toEqual({ code: 1, signal: null });
    const [first, ...more] = program.log().trimEnd().split('\n');
    expect(first).toBe(why);
    // What to do about it may follow, but nothing only a programmer can read.
    expect(more.join('\n')).not.toMatch(/^\s+at |Error|Refusal|node_modules/m);
    expect(discord.presence).toBeUndefined();
  });
});
