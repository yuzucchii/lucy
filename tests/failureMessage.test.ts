import { describe, expect, test } from 'vitest';
import { failureMessage, HearingError, isWorthAnotherTry } from '../src/chat';
import { GATEWAY_ERROR_KINDS, GatewayError, type GatewayErrorKind } from '../src/llm/gateway';

const failure = (kind: GatewayErrorKind): GatewayError =>
  new GatewayError('AI Gateway returned HTTP 418: key sk-123 of team acme', 418, { kind });

describe('what someone is told when answering failed', () => {
  test.each(GATEWAY_ERROR_KINDS)('after "%s" is a sentence of its own, without anything internal', (kind) => {
    const others = GATEWAY_ERROR_KINDS.filter((other) => other !== kind);
    for (const isOwner of [false, true]) {
      const told = failureMessage(failure(kind), isOwner);
      expect(told).toMatch(/^[A-Z].*\.$/);
      expect(told).not.toMatch(/418|sk-123|acme|gateway returned|undefined/i);
      for (const other of others) expect(told).not.toBe(failureMessage(failure(other), isOwner));
    }
  });

  test('names no setting to anyone but the owner, who hears what to look at', () => {
    for (const kind of GATEWAY_ERROR_KINDS) expect(failureMessage(failure(kind))).not.toMatch(/[A-Z]+_[A-Z_]+|\blog\b/);

    expect(failureMessage(failure('no-credit'), true)).toContain('AI Gateway');
    expect(failureMessage(failure('busy'), true)).toContain('MODEL_FALLBACKS');
    expect(failureMessage(failure('timeout'), true)).toContain('MODEL_ID');
    expect(failureMessage(failure('policy'), true)).toContain('DATA_POLICY');
    expect(failureMessage(failure('refused'), true)).toContain('AI_GATEWAY_API_KEY');
    expect(failureMessage(failure('unreadable'), true)).toContain('log');
  });

  test('is about the voice message when that was not turned into text, whatever the reason', () => {
    const reasons = [...GATEWAY_ERROR_KINDS.map(failure), new Error('ENOENT: /Users/me/data/chatbot.db')];
    for (const reason of reasons) {
      const unheard = new HearingError(reason);
      const member = failureMessage(unheard);
      expect(member).toMatch(/^I could not listen to your voice message\. .*rite it to me instead\.$/);
      expect(member).not.toMatch(/[A-Z]+_[A-Z_]+|\blog\b/);

      const owner = failureMessage(unheard, true);
      expect(owner).toMatch(/^I could not listen to your voice message\. .*\bTRANSCRIBE_MODEL_ID\b.*\.$/);
      // The model that answers has nothing to do with it.
      expect(owner).not.toMatch(/\bMODEL_ID\b|MODEL_FALLBACKS/);
      for (const told of [member, owner]) expect(told).not.toMatch(/418|sk-123|acme|ENOENT|undefined/);

      // The button stands there for as long as the text speaks of it, and as it would for the reason itself.
      expect(isWorthAnotherTry(unheard)).toBe(isWorthAnotherTry(reason));
      for (const told of [member, owner]) expect(/try again/i.test(told)).toBe(isWorthAnotherTry(unheard));
    }
    const owners = reasons.map((reason) => failureMessage(new HearingError(reason), true));
    expect(new Set(owners).size).toBe(reasons.length);
  });

  test('gives nothing away of an error that is not from the gateway', () => {
    for (const error of [new Error('ENOENT: /Users/me/data/chatbot.db'), 'boom', undefined]) {
      expect(failureMessage(error)).toBe('Something went wrong on my side, so I have no answer. Try again in a moment.');
      expect(failureMessage(error, true)).toContain('The log says what it was.');
    }
  });

  test('speaks of trying again only when that can help', () => {
    const helps = GATEWAY_ERROR_KINDS.filter((kind) => isWorthAnotherTry(failure(kind)));

    expect(helps).toEqual(['busy', 'timeout', 'unreadable']);
    expect(isWorthAnotherTry(new Error('boom'))).toBe(true);
    for (const kind of GATEWAY_ERROR_KINDS) {
      const told = failureMessage(failure(kind)).toLowerCase();
      expect(told.includes('try again')).toBe(helps.includes(kind));
    }
  });
});
