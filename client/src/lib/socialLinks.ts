/**
 * A person's typed social handle or link → an address that is safe to open.
 * The text is theirs, so only that site's own https address ever comes out.
 */
export type SocialSite = 'twitter' | 'instagram' | 'youtube';

const SITES: Record<SocialSite, { hosts: string[]; base: string }> = {
  twitter: { hosts: ['twitter.com', 'x.com'], base: 'https://x.com/' },
  instagram: { hosts: ['instagram.com'], base: 'https://www.instagram.com/' },
  youtube: { hosts: ['youtube.com', 'youtu.be'], base: 'https://www.youtube.com/@' },
};

export function socialUrl(site: SocialSite, value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  const { hosts, base } = SITES[site];
  if (/^@?[\w.-]{1,50}$/.test(text) && !hosts.some((h) => text.toLowerCase().endsWith(h))) {
    return base + text.replace(/^@/, '');
  }
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    const host = url.hostname.replace(/^(www|m)\./, '');
    if (!hosts.includes(host) || url.username || url.port) return null;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

/** Our Discord server. The invite never expires; if it is ever deleted, replace it here. */
export const DISCORD_INVITE = 'https://discord.gg/eg3zvnwcTj';
