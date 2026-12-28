import { beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../src/database';
import { PeopleSettings } from '../src/people';
import { Refusal } from '../src/refusal';

const ALICE = '800000000000000001';
const BOB = '800000000000000002';

describe('the settings of people', () => {
  let database: Database;
  let people: PeopleSettings;
  beforeEach(async () => {
    database = await openDatabase(':memory:');
    people = new PeopleSettings({ database, timeZone: 'Europe/Berlin' });
    return (): Promise<void> => database.close();
  });

  test('give the time zone of the bot to whoever has set none', async () => {
    expect(await people.timeZoneOf(ALICE)).toEqual({ zone: 'Europe/Berlin', own: false });
  });

  test('keep the time zone of each person under its proper name, however it was written', async () => {
    expect(await people.setTimeZone(ALICE, 'new york')).toBe('America/New_York');
    expect(await people.setTimeZone(BOB, 'Europe/Berlin')).toBe('Europe/Berlin');

    expect(await people.timeZoneOf(ALICE)).toEqual({ zone: 'America/New_York', own: true });
    // It is theirs also when it is the same as that of the bot, which the host may change.
    expect(await people.timeZoneOf(BOB)).toEqual({ zone: 'Europe/Berlin', own: true });
  });

  test.each([
    ['Hyderabad', 'Asia/Kolkata or Asia/Karachi'],
    ['mun', 'Europe/Berlin'],
  ])('ask which time zone it is when "%s" leaves it open', async (typed: string, choices: string) => {
    const refused = people.setTimeZone(ALICE, typed);

    await expect(refused).rejects.toBeInstanceOf(Refusal);
    await expect(refused).rejects.toThrow(`I am not sure which time zone you mean. Is it ${choices}?`);
    expect(await people.timeZoneOf(ALICE)).toMatchObject({ own: false });
  });

  test('take the latest time zone, and leave it alone when a new one is none', async () => {
    await people.setTimeZone(ALICE, 'Tokyo');
    await people.setTimeZone(ALICE, 'Lisbon');

    const refused = people.setTimeZone(ALICE, 'the moon');

    await expect(refused).rejects.toBeInstanceOf(Refusal);
    await expect(refused).rejects.toThrow('I do not know that place. Try a larger city near you, or a name such as');
    expect(await people.timeZoneOf(ALICE)).toEqual({ zone: 'Europe/Lisbon', own: true });
  });

  test('are forgotten for one person alone, and say whether there were any', async () => {
    await people.setTimeZone(ALICE, 'Tokyo');
    await people.setTimeZone(BOB, 'Tokyo');

    expect(await people.forget(ALICE)).toBe(true);
    expect(await people.forget(ALICE)).toBe(false);

    expect(await people.timeZoneOf(ALICE)).toEqual({ zone: 'Europe/Berlin', own: false });
    expect(await people.timeZoneOf(BOB)).toEqual({ zone: 'Asia/Tokyo', own: true });
  });

  test('are still there for what reads the same database later', async () => {
    await people.setTimeZone(ALICE, 'Tokyo');

    const later = new PeopleSettings({ database, timeZone: 'UTC' });

    expect(await later.timeZoneOf(ALICE)).toEqual({ zone: 'Asia/Tokyo', own: true });
    expect(await later.timeZoneOf(BOB)).toEqual({ zone: 'UTC', own: false });
  });
});
