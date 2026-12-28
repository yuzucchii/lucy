import { afterEach, describe, expect, test } from 'vitest';
import { ALICE, BOT, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { fakeMalachite } from '../fakeMalachite';

let world: TestWorld;

afterEach(async () => {
  await world.close();
});

/** What the model was sent with one of the questions, by the place of the question. */
const sent = (role: 'system' | 'user', question: number = -1): string =>
  world.model.requests.at(question)?.messages.find((message) => message.role === role)?.content ?? '';

describe('what the model reads when someone asks in Discord', () => {
  test('begins the same for every question of a member', async () => {
    world = await setup();
    world.model.state.answer = 'It is on the fridge.';

    await world.post('Where is the wifi password?', { mention: true });
    await world.post('And who wrote it there?', { mention: true });

    expect(sent('system', 0)).toMatch(/^You are \S+, a member of this Discord server/);
    expect(sent('system', 1)).toBe(sent('system', 0));
  });

  test('marks what the bot said before as its own words', async () => {
    world = await setup();

    await world.post('Where is the wifi password?', { mention: true });
    // Discord tells the bot of its own messages as well, which the fake one leaves to the test.
    await world.post('It is on the fridge.', { author: { ...ALICE, id: BOT, username: 'helper', bot: true } });
    await world.post('Are you sure?', { mention: true });

    expect(sent('user')).toMatch(/^\[#\d+\] \S+ \S+ #general alice: @you Where is the wifi password\?$/m);
    expect(sent('user')).toMatch(/^\[#\d+\] \S+ \S+ #general you: It is on the fridge\.$/m);
    expect(sent('user')).toMatch(/ asks you: Are you sure\?$/);
    expect(sent('user')).not.toContain(BOT);
  });

  test('has the time where the asker lives', async () => {
    world = await setup({ now: () => Date.UTC(2026, 11, 26, 20, 40), timeZone: 'Europe/Berlin' });

    await world.post('what time is it?', { mention: true });

    expect(sent('user')).toContain('Saturday, 26 December 2026, 21:40 (Europe/Berlin)');
  });

  test('offers reactions only when there is a message to put them on', async () => {
    world = await setup();

    await world.post('thanks', { mention: true });
    expect(sent('system')).toContain('[react ❤️]');

    await world.as(ALICE).run('ask', { question: 'thanks' });
    expect(sent('system')).not.toContain('[react');
  });

  test('tells the owner what to do in Malachite, and a member that this is not theirs', async () => {
    world = await setup({ malachite: fakeMalachite().client });

    await world.post('what are the agents doing?', { author: OWNER, mention: true });
    expect(sent('system')).toContain('You act for the person asking in Malachite');
    expect(sent('system')).toMatch(/What was said here is among the messages you have, or found with `search_messages`/);

    await world.post('what are the agents doing?', { author: ALICE, mention: true });
    expect(sent('system')).toContain("that takes a permission from the bot's owner");
    expect(sent('system')).not.toContain('Guides to your tools');
  });
});
