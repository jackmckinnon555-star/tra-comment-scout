import { getStore, type Store } from '@netlify/blobs';

// Tracks which comment IDs we've already classified, per container (YouTube
// channel ID or LinkedIn post URL). Scheduled daily scans use this to skip
// re-classifying noise the user already saw.
//
// Trade-off: we cap each container's set at MAX_PER_CONTAINER so the blob
// stays small. LRU-ish — oldest entries fall out first.

const STORE_NAME = 'comment-scout-seen';
const MAX_PER_CONTAINER = 5000;

function store(): Store {
  return getStore(STORE_NAME);
}

function keyFor(containerKey: string): string {
  // Container keys can be URLs with slashes; encode so they form a single blob key.
  return `seen-${encodeURIComponent(containerKey)}`;
}

export async function getSeen(containerKey: string): Promise<Set<string>> {
  const raw = await store().get(keyFor(containerKey), { type: 'json' });
  if (!raw || !Array.isArray(raw)) return new Set();
  return new Set(raw as string[]);
}

export async function putSeen(containerKey: string, ids: Iterable<string>): Promise<void> {
  // Bounded array — keep tail (most recent) since new IDs are appended.
  const arr = Array.from(ids);
  const trimmed = arr.length > MAX_PER_CONTAINER ? arr.slice(-MAX_PER_CONTAINER) : arr;
  await store().setJSON(keyFor(containerKey), trimmed);
}
