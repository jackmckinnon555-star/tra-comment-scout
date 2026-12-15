import { getStore, type Store } from '@netlify/blobs';
import type { Scan, ScanBlob } from '../../shared/types.js';

const STORE_NAME = 'comment-scout-scans';
const INDEX_KEY = '_index';

function store(): Store {
  return getStore(STORE_NAME);
}

export async function readIndex(): Promise<string[]> {
  const raw = await store().get(INDEX_KEY, { type: 'json' });
  if (!raw || !Array.isArray(raw)) return [];
  return raw as string[];
}

async function writeIndex(ids: string[]) {
  await store().setJSON(INDEX_KEY, ids);
}

export async function addScanToIndex(id: string) {
  const ids = await readIndex();
  if (ids.includes(id)) return;
  ids.unshift(id);
  await writeIndex(ids.slice(0, 100));
}

export async function getScan(id: string): Promise<ScanBlob | null> {
  const raw = await store().get(`scan-${id}`, { type: 'json' });
  return (raw as ScanBlob) ?? null;
}

export async function putScan(blob: ScanBlob): Promise<void> {
  await store().setJSON(`scan-${blob.scan.id}`, blob);
}

export async function listScans(limit = 25): Promise<Scan[]> {
  const ids = (await readIndex()).slice(0, limit);
  const out: Scan[] = [];
  await Promise.all(ids.map(async (id) => {
    try {
      const b = await getScan(id);
      if (b?.scan) out.push(b.scan);
    } catch { /* skip */ }
  }));
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return out;
}
