import { describe, expect, it } from 'vitest';
import { socialUrl } from '../socialLinks';

describe('social links on a profile', () => {
  it('turns a handle or a link into that site’s address', () => {
    expect(socialUrl('twitter', '@ada')).toBe('https://x.com/ada');
    expect(socialUrl('instagram', 'http://instagram.com/ada')).toBe('https://instagram.com/ada');
    expect(socialUrl('youtube', 'www.youtube.com/@ada')).toBe('https://www.youtube.com/@ada');
    expect(socialUrl('twitter', '')).toBeNull();
  });
  it.each([
    'javascript:alert(1)', 'https://evil.test/instagram.com', 'https://instagram.com.evil.test/a',
    'https://instagram.com@evil.test', 'data:text/html,hi', '"><script>',
  ])('refuses %s', (v) => expect(socialUrl('instagram', v)).toBeNull());
});
