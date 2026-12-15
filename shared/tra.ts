// Track Record Assets' authoritative social-media identities. Source: TRA's
// public website footer at tra-production/index.html. Used as the only
// allowed scan targets — the SPA does not accept user-supplied handles.
//
// Each platform's identifier can be overridden at runtime via env var so an
// ops person can update without a code change if TRA ever renames a channel.

// Three platforms have a free scan path; three don't. Keep all six in the
// type system so the UI can show the unavailable ones with a "no free option"
// tooltip rather than hiding them entirely — easier for users to discover
// the limitation than to wonder why they're missing.

export const FREE_PLATFORMS = ['youtube', 'tiktok', 'twitter'] as const;
export const PAID_ONLY_PLATFORMS = ['linkedin', 'instagram', 'facebook'] as const;
export const PLATFORMS = [...FREE_PLATFORMS, ...PAID_ONLY_PLATFORMS] as const;

export type Platform = (typeof PLATFORMS)[number];
export type FreePlatform = (typeof FREE_PLATFORMS)[number];

export function isFreePlatform(p: Platform): p is FreePlatform {
  return (FREE_PLATFORMS as readonly Platform[]).includes(p);
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitter: 'Twitter / X',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  facebook: 'Facebook',
};

// Why a platform is disabled in the free build. Shown in the UI on the
// disabled toggles so users know it's not a bug.
export const PAID_ONLY_REASON: Record<typeof PAID_ONLY_PLATFORMS[number], string> = {
  linkedin: 'LinkedIn blocks free comment scrapers — needs paid Apify.',
  instagram: 'Instagram blocks free comment scrapers — needs paid Apify.',
  facebook: 'Facebook blocks free comment scrapers — needs paid Apify.',
};

interface TraIdentities {
  youtube: { handle: string };
  tiktok: { handle: string };
  twitter: { handle: string };
  linkedin: { companyUrl: string };
  instagram: { handle: string };
  facebook: { pageUrl: string };
}

const DEFAULTS: TraIdentities = {
  youtube: { handle: '@trackrecordassets' },
  tiktok: { handle: 'trackrecordassets' },
  twitter: { handle: 'TRAinvesting' },
  linkedin: { companyUrl: 'https://www.linkedin.com/company/trackrecordassets' },
  instagram: { handle: 'trackrecordassets' },
  facebook: { pageUrl: 'https://www.facebook.com/trackrecordassets' },
};

export function getTraIdentities(env: Record<string, string | undefined> = {}): TraIdentities {
  return {
    youtube:   { handle:     env.TRA_YOUTUBE_HANDLE     ?? DEFAULTS.youtube.handle     },
    tiktok:    { handle:     env.TRA_TIKTOK_HANDLE      ?? DEFAULTS.tiktok.handle      },
    twitter:   { handle:     env.TRA_TWITTER_HANDLE     ?? DEFAULTS.twitter.handle     },
    linkedin:  { companyUrl: env.TRA_LINKEDIN_URL       ?? DEFAULTS.linkedin.companyUrl },
    instagram: { handle:     env.TRA_INSTAGRAM_HANDLE   ?? DEFAULTS.instagram.handle   },
    facebook:  { pageUrl:    env.TRA_FACEBOOK_URL       ?? DEFAULTS.facebook.pageUrl   },
  };
}
