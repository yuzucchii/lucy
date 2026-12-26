import { describe, expect, test } from 'vitest';
import { bareId, progressReader, type ReplyProgress } from '../src/malachite/replyProgress';

const AGENT = '01AAAAAAAAAAAAAAAAAAAAAAAA';

/** What a reader reports for the lines it is given. */
function read(...lines: (string | object)[]): ReplyProgress[] {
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
