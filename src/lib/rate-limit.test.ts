import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { ipKey, rateLimit, trustedClientIp } from './rate-limit';

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://lunidex.app/api/test', { headers });
}

describe('trusted client IP rate-limit identity', () => {
  it('uses the rightmost non-empty forwarded address', () => {
    expect(trustedClientIp(makeRequest({
      'x-forwarded-for': '198.51.100.10, 203.0.113.7, ',
      'x-real-ip': '192.0.2.1',
    }))).toBe('203.0.113.7');
  });

  it('treats rotated caller-supplied prefixes as the same client', () => {
    const first = makeRequest({ 'x-forwarded-for': '198.51.100.10, 203.0.113.7' });
    const rotated = makeRequest({ 'x-forwarded-for': '198.51.100.11, 203.0.113.7' });

    expect(ipKey(first)).toBe(ipKey(rotated));
    const key = `rate-limit-test:${ipKey(first)}`;
    expect(rateLimit(key, 1)).toBe(true);
    expect(rateLimit(`rate-limit-test:${ipKey(rotated)}`, 1)).toBe(false);
  });

  it('does not use X-Real-IP when the trusted forwarded address is absent', () => {
    expect(trustedClientIp(makeRequest({ 'x-real-ip': '203.0.113.7' }))).toBe('unknown');
    expect(ipKey(makeRequest({ 'x-real-ip': '203.0.113.7' }))).toBe(ipKey(makeRequest()));
  });

  it('strips internal proxy hops from the right while keeping standalone loopback', () => {
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': '203.0.113.10, 172.18.0.4' }))).toBe('203.0.113.10');
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': '8.8.8.8, 198.51.100.2' }))).toBe('198.51.100.2');
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': '127.0.0.1' }))).toBe('127.0.0.1');
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': '::1' }))).toBe('::1');
  });

  it('isolates rate limits across distinct clients and shares buckets on left-side spoofing', () => {
    const clientA = makeRequest({ 'x-forwarded-for': '203.0.113.10' });
    const clientB = makeRequest({ 'x-forwarded-for': '203.0.113.20' });
    const scope = 'rate-limit-isolation-test';

    expect(rateLimit(`${scope}:${ipKey(clientA)}`, 1)).toBe(true);
    expect(rateLimit(`${scope}:${ipKey(clientA)}`, 1)).toBe(false);
    expect(rateLimit(`${scope}:${ipKey(clientB)}`, 1)).toBe(true);

    const spoofA = makeRequest({ 'x-forwarded-for': '8.8.8.8, 203.0.113.10' });
    const spoofB = makeRequest({ 'x-forwarded-for': '1.1.1.1, 203.0.113.10' });
    const spoofScope = 'rate-limit-spoof-test';

    expect(ipKey(spoofA)).toBe(ipKey(spoofB));
    expect(rateLimit(`${spoofScope}:${ipKey(spoofA)}`, 1)).toBe(true);
    expect(rateLimit(`${spoofScope}:${ipKey(spoofB)}`, 1)).toBe(false);
  });

  it('rejects forged non-IP values in x-forwarded-for', () => {
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': 'not-an-ip' }))).toBe('unknown');
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': '203.0.113.10, forged-hop' }))).toBe('unknown');
    expect(trustedClientIp(makeRequest({ 'x-forwarded-for': 'forged-left, 203.0.113.10' }))).toBe('203.0.113.10');
  });
});
