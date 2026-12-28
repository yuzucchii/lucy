import { describe, expect, test } from 'vitest';
import { bareId, progressReader, type ReplyProgress, withoutCutOff } from '../src/malachite/replyProgress';
import { began, OTHER, pushed, wrote } from './fakeReplyAgent';

const AGENT = '01AAAAAAAAAAAAAAAAAAAAAAAA';

/** What a reader reports for the lines it is given. */
function read(...lines: unknown[]): ReplyProgress[] {
  const reported: ReplyProgress[] = [];
  const next = progressReader(`ag_${AGENT}`, ['the-discord-token'], (progress: ReplyProgress): void => {
    reported.push(progress);
  });
  for (const line of lines) next(typeof line === 'string' ? line : JSON.stringify(line));
  return reported;
}

const permission = (state: string, subject: object, event = 'permission_requested') => ({
  event,
  data: { id: 'p1', agent: AGENT, reason: '', subject, resolution: { state } },
});

describe('bareId', () => {
  test('reads an id in either form as the same', () => {
    expect(bareId(`ag_${AGENT.toLowerCase()}`)).toBe(AGENT);
    expect(bareId(AGENT)).toBe(AGENT);
  });
});

describe('progressReader', () => {
  test('asks once for an approval, and says that it was denied', () => {
    const subject = { type: 'network', host: 'example.com' };

    const reported = read(
      permission('pending', subject),
      permission('pending', subject),
      permission('denied', subject, 'permission_resolved'),
    );

    expect(reported).toEqual([
      { kind: 'approval', id: 'p1', action: 'reach a host', detail: 'example.com', exact: true, reason: '' },
      { kind: 'decided', id: 'p1', allowed: false },
    ]);
  });

  test('blanks the bot’s secrets out of what is asked for', () => {
    const [asked] = read(permission('pending', { type: 'tool', name: 'fetch', input: { key: 'the-discord-token' } }));

    expect(asked).toMatchObject({ action: 'use the tool `fetch`', detail: '{\n  "key": "[secret]"\n}', exact: false });
  });

  test('passes over lines that are no events of interest', () => {
    const delta = { event: 'message_delta', data: { id: 'unknown', delta: { type: 'text', index: 0, text: 'x' } } };

    expect(read('', '{', 'not delivered, only kept in #lucy', { event: 'lagged', data: { skipped: 1 } }, delta)).toEqual(
      [],
    );
  });
});

const text = (words: string) => ({ type: 'text', text: words });
/** The texts a reader reports, in order. */
const texts = (...lines: unknown[]): string[] =>
  read(...lines).flatMap((progress): string | string[] => (progress.kind === 'text' ? progress.text : []));

describe('the preview of what the agent writes', () => {
  test('grows with each piece, up to the last word that is written to its end', () => {
    expect(texts(began('m1'), pushed('m1', text('')), wrote('m1', 'The bui'), wrote('m1', 'ld is '), wrote('m1', 'green. '))).toEqual(
      ['The ', 'The build is ', 'The build is green. '],
    );
  });

  test('has the last word once another part follows, and sets parts apart', () => {
    const lines = [
      began('m1'),
      pushed('m1', text('Let me look')),
      pushed('m1', { type: 'tool_call', name: 'Bash' }),
      pushed('m1', text('')),
      wrote('m1', 'It is red. ', 2),
    ];

    expect(texts(...lines)).toEqual(['Let me ', 'Let me look', 'Let me look\n\nIt is red. ']);
  });

  test('starts with what a message has when it is begun, and over with the next one', () => {
    const begun = { event: 'message_created', data: { id: 'm1', author: { type: 'agent', id: AGENT }, parts: [text('Hello there, ')] } };

    expect(texts(begun, wrote('m1', 'you. '), began('m2'), wrote('m1', 'Late. '))).toEqual([
      'Hello there, ',
      'Hello there, you. ',
      '',
    ]);
  });

  test('has the last word also when a mark after it says that it has ended', () => {
    const pieces = ['It is do', 'ne. See (', 'below)', ':\n```', '\nx = 1'];

    expect(texts(began('m1'), pushed('m1', text('')), ...pieces.map((piece) => wrote('m1', piece)))).toEqual([
      'It is ',
      'It is done. See (',
      'It is done. See ',
      'It is done. See (below):\n```',
      'It is done. See (below):\n```\nx = ',
    ]);
  });

  test('does not wait for a space where words are written without any', () => {
    expect(texts(began('m1'), pushed('m1', text('ビルドは成功')))).toEqual(['ビルドは成功']);
  });

  test.each([
    ['a key of the bot', ['It is the-disc', 'ord-token, so ', 'keep it.']],
    ['a key of the bot, cut at each of its characters', ['It is ', ...'the-discord-token', ', so ']],
    ['a key known by its shape', ['It is sk-abcdefgh', 'ijklmnopqrstuvwx', ' so ']],
    ['a key after its name', ['Set API_KEY=abc', 'defgh', ' so ']],
  ])('never shows a part of %s that arrives in pieces', (_, pieces) => {
    const seen = texts(began('m1'), pushed('m1', text('')), ...pieces.map((piece) => wrote('m1', piece)));

    expect(seen.join('\n')).not.toMatch(/the-|disc|sk-|abc|ijkl|=\w/);
    expect(seen.at(-1)).toContain('[secret]');
  });

  test('never shows the first words of a key that has spaces', () => {
    const seen: string[] = [];
    const next = progressReader(AGENT, ['open sesame now'], (progress): void => {
      if (progress.kind === 'text') seen.push(progress.text);
    });
    for (const line of [began('m1'), pushed('m1', text('Say ')), wrote('m1', 'open '), wrote('m1', 'sesame '), wrote('m1', 'now ')]) {
      next(JSON.stringify(line));
    }

    expect(seen).toEqual(['Say ', 'Say [secret] ']);
  });

  test('leaves out what is of another agent, fits nowhere or is not understood', () => {
    const odd = (delta: object) => ({ event: 'message_delta', data: { id: 'm1', delta } });
    const lines = [
      wrote('m1', 'too early '),
      began('m2', OTHER),
      wrote('m2', 'not mine '),
      began('m1'),
      wrote('m1', 'before its part '),
      pushed('m1', text('One ')),
      wrote('m1', 'no such part ', 7),
      wrote('m1', 'no such part ', -1),
      odd({ type: 'text', index: 'x', text: 'odd ' }),
      odd({ type: 'text', index: 0, text: { value: 'odd ' } }),
      odd({ type: 'replace', index: 0, text: 'odd ' }),
      pushed('m1', { type: 'tool_call', name: 'Bash' }),
      wrote('m1', 'not a text ', 1),
      wrote('m1', 'two '),
    ];

    expect(texts(...lines)).toEqual(['One ', 'One two ']);
  });

  test('takes nothing away from what the agent does: a step with an odd text still counts', () => {
    const reported = read(began('m1'), pushed('m1', { type: 'tool_call', name: 'Bash', text: 7 }), began('m1'));

    expect(reported).toEqual([{ kind: 'step', count: 1, tool: 'Bash', about: undefined }]);
  });

  test('counts what a message had done when it was begun once, also when it is said twice', () => {
    const parts = [{ type: 'tool_call', name: 'Bash' }];
    const begun = { event: 'message_created', data: { id: 'm1', author: { type: 'agent', id: AGENT }, parts } };

    expect(read(begun, begun)).toHaveLength(1);
  });
});

describe('withoutCutOff', () => {
  test.each([
    ['the beginning of a key of the bot', 'It is the-disc', 'It is …'],
    ['the beginning of a key known by its shape', 'It is sk-abcdefghijklm', 'It is …'],
    ['a password in an address', 'db is postgres://admin:hunter2pass', 'db is …'],
    ['any other last word, which could be one', 'As far as I got', 'As far as I …'],
  ])('leaves out %s', (_, written, shown) => {
    expect(withoutCutOff(written, ['the-discord-token'])).toBe(shown);
  });

  test.each(['It is done.', 'It is done: ', 'npm test\n```', 'ビルドは成功', ''])('keeps all of %j, which has ended', (written) => {
    expect(withoutCutOff(written, ['the-discord-token'])).toBe(written);
  });
});
