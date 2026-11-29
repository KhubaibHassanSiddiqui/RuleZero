import { describe, expect, it } from 'vitest';
import { clientAddress, UNKNOWN_ADDRESS } from '../../src/server/infrastructure/http/client-address';

const from = (headers: Record<string, string>, hosted = true) => clientAddress(new Headers(headers), hosted);

describe('client address', () => {
  it('believes no header outside a hosted deployment', () => {
    expect(from({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7' }, false)).toBeNull();
    expect(from({}, false)).toBeNull();
  });

  it("reads the platform's address, and the first forwarded one without it", () => {
    expect(from({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' })).toBe('203.0.113.7');
    expect(from({ 'x-forwarded-for': ' 198.51.100.1, 10.0.0.1' })).toBe('198.51.100.1');
  });

  it('counts a whole IPv6 /64 as one network, however it is written', () => {
    const one = from({ 'x-real-ip': '2001:db8:12:34:aaaa:bbbb:cccc:dddd' });
    expect(one).toBe('2001:db8:12:34::/64');
    expect(from({ 'x-real-ip': '2001:0DB8:0012:0034::1' })).toBe(one);
    expect(from({ 'x-real-ip': '2001:db8:12:35::1' })).not.toBe(one);
    expect(from({ 'x-real-ip': '2001:db8::1' })).toBe('2001:db8:0:0::/64');
    expect(from({ 'x-real-ip': '::1' })).toBe('0:0:0:0::/64');
    expect(from({ 'x-real-ip': '::ffff:203.0.113.7' })).toBe('203.0.113.7');
  });

  it('puts every unreadable hosted address in one shared allowance', () => {
    for (const value of ['', 'not-an-address', '999.1.1.1', 'fe80::1%eth0', '203.0.113.7:443']) {
      expect(from({ 'x-real-ip': value }), value).toBe(UNKNOWN_ADDRESS);
    }
    expect(from({})).toBe(UNKNOWN_ADDRESS);
  });
});
