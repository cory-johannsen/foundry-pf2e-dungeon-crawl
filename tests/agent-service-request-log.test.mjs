import { describe, it, expect } from 'vitest';
import {
  formatRequestLine,
  parseUpstreamStatus,
  classifyOutcome
} from '../tools/agent-service/request-log.mjs';

describe('formatRequestLine', () => {
  it('formats the four documented example lines byte-exact', () => {
    expect(
      formatRequestLine({
        method: 'POST', path: '/v1/combat-candidates', status: 200, ms: 18342,
        upstreamMs: 18102, provider: 'litellm', tier: 'reasoning', model: 'reasoning', outcome: 'ok'
      })
    ).toBe('agent-service: POST /v1/combat-candidates status=200 ms=18342 upstreamMs=18102 provider=litellm tier=reasoning model=reasoning outcome=ok');
    expect(
      formatRequestLine({
        method: 'POST', path: '/v1/combat-candidates', status: 502, ms: 30011,
        upstreamMs: 30004, provider: 'litellm', outcome: 'upstream-timeout'
      })
    ).toBe('agent-service: POST /v1/combat-candidates status=502 ms=30011 upstreamMs=30004 provider=litellm outcome=upstream-timeout');
    expect(
      formatRequestLine({
        method: 'POST', path: '/v1/combat-decision', status: 502, ms: 912,
        upstreamMs: 905, provider: 'litellm', upstreamStatus: 429, outcome: 'upstream-error'
      })
    ).toBe('agent-service: POST /v1/combat-decision status=502 ms=912 upstreamMs=905 provider=litellm upstreamStatus=429 outcome=upstream-error');
    expect(
      formatRequestLine({ method: 'POST', path: '/v1/combat-decision', status: undefined, ms: 35004, outcome: 'client-abort' })
    ).toBe('agent-service: POST /v1/combat-decision status=- ms=35004 outcome=client-abort');
  });

  it('omits unknown fields rather than leaving them blank', () => {
    const line = formatRequestLine({
      method: 'GET', path: '/v1/health', status: 200, ms: 1,
      provider: '', tier: null, model: undefined, upstreamMs: NaN, outcome: 'ok'
    });
    expect(line).toBe('agent-service: GET /v1/health status=200 ms=1 outcome=ok');
  });

  it('rounds ms to an integer', () => {
    expect(formatRequestLine({ method: 'GET', path: '/x', status: 200, ms: 12.7, outcome: 'ok' })).toContain(' ms=13 ');
  });

  it('turns whitespace, newlines, control characters and = in values into _', () => {
    const line = formatRequestLine({
      method: 'POST', path: '/v1/x', status: 200, ms: 1,
      provider: 'a b\nc\td\r=e\u0000f', outcome: 'ok'
    });
    expect(line).toBe('agent-service: POST /v1/x status=200 ms=1 provider=a_b_c_d__e_f outcome=ok');
    expect(line.split('\n')).toHaveLength(1);
  });

  it('truncates values at 64 chars', () => {
    const line = formatRequestLine({ method: 'POST', path: '/v1/x', status: 200, ms: 1, model: 'm'.repeat(200), outcome: 'ok' });
    expect(line).toContain(` model=${'m'.repeat(64)} outcome=ok`);
    expect(line).not.toContain('m'.repeat(65));
  });

  it('strips the query string from the path and caps it at 80 chars', () => {
    const q = formatRequestLine({ method: 'GET', path: '/v1/health?token=secret-abc', status: 200, ms: 1, outcome: 'ok' });
    expect(q).toBe('agent-service: GET /v1/health status=200 ms=1 outcome=ok');
    expect(q).not.toContain('secret');
    const long = formatRequestLine({ method: 'GET', path: '/' + 'p'.repeat(300), status: 404, ms: 1, outcome: 'invalid' });
    expect(long).toContain(` /${'p'.repeat(79)} status=404`);
    expect(long).not.toContain('p'.repeat(80));
  });

  it('keeps a sanitized method and never emits a newline from a hostile path', () => {
    const line = formatRequestLine({ method: 'GE T', path: '/a\nb c', status: 404, ms: 1, outcome: 'invalid' });
    expect(line.split('\n')).toHaveLength(1);
    expect(line).toBe('agent-service: GE_T /a_b_c status=404 ms=1 outcome=invalid');
  });

  it('only prints allowlisted fields (ignores extra keys such as bodies or headers)', () => {
    const line = formatRequestLine({
      method: 'POST', path: '/v1/x', status: 200, ms: 1, outcome: 'ok',
      authorization: 'Bearer SECRET', body: 'PROMPT', error: 'ERRTEXT', usage: { t: 1 }, cost: 3
    });
    expect(line).not.toMatch(/SECRET|PROMPT|ERRTEXT|usage|cost|authorization/i);
  });
});

describe('parseUpstreamStatus', () => {
  it('extracts only the number from a "request failed (NNN)" message', () => {
    expect(parseUpstreamStatus(new Error('litellm: request failed (502): upstream said hi'))).toBe(502);
    expect(parseUpstreamStatus({ message: 'x: request failed (429): slow down' })).toBe(429);
  });
  it('returns null for anything else', () => {
    expect(parseUpstreamStatus(new Error('boom'))).toBeNull();
    expect(parseUpstreamStatus(new Error('request failed (99)'))).toBeNull();
    expect(parseUpstreamStatus(new Error('request failed (600)'))).toBeNull();
    expect(parseUpstreamStatus(new Error('request failed (099)'))).toBeNull();
    expect(parseUpstreamStatus(null)).toBeNull();
    expect(parseUpstreamStatus(undefined)).toBeNull();
    expect(parseUpstreamStatus('request failed (502)')).toBeNull();
    expect(parseUpstreamStatus({ message: 42 })).toBeNull();
  });
  it('never returns message text', () => {
    const r = parseUpstreamStatus(new Error('request failed (500): Bearer SECRET prompt'));
    expect(typeof r).toBe('number');
    expect(String(r)).not.toMatch(/SECRET|prompt/);
  });
});

describe('classifyOutcome', () => {
  const c = (o) => classifyOutcome(o);
  it('not finished is client-abort regardless of status', () => {
    expect(c({ status: 200, finished: false })).toBe('client-abort');
    expect(c({ status: undefined, errName: 'TimeoutError', finished: false })).toBe('client-abort');
  });
  it('200/204 are ok', () => {
    expect(c({ status: 200, finished: true })).toBe('ok');
    expect(c({ status: 204, finished: true })).toBe('ok');
  });
  it('400/401/404/405 are invalid', () => {
    for (const status of [400, 401, 404, 405]) expect(c({ status, finished: true })).toBe('invalid');
  });
  it('TimeoutError / AbortError is upstream-timeout', () => {
    expect(c({ status: 502, errName: 'TimeoutError', finished: true })).toBe('upstream-timeout');
    expect(c({ status: 502, errName: 'AbortError', finished: true })).toBe('upstream-timeout');
  });
  it('other >=500 is upstream-error', () => {
    expect(c({ status: 502, finished: true })).toBe('upstream-error');
    expect(c({ status: 500, errName: 'Error', finished: true })).toBe('upstream-error');
  });
  it('other 2xx/3xx ok, other 4xx invalid', () => {
    expect(c({ status: 201, finished: true })).toBe('ok');
    expect(c({ status: 302, finished: true })).toBe('ok');
    expect(c({ status: 429, finished: true })).toBe('invalid');
  });
});
