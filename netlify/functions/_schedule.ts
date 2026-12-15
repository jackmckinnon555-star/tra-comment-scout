import { getStore, type Store } from '@netlify/blobs';
import type { ScheduledScan } from '../../shared/types.js';

const STORE_NAME = 'comment-scout-schedules';
const INDEX_KEY = '_index';

function store(): Store {
  return getStore(STORE_NAME);
}

export async function listSchedules(): Promise<ScheduledScan[]> {
  const ids = (await store().get(INDEX_KEY, { type: 'json' })) as string[] | null;
  if (!ids?.length) return [];
  const out: ScheduledScan[] = [];
  await Promise.all(ids.map(async (id) => {
    const raw = await store().get(`schedule-${id}`, { type: 'json' });
    if (raw) out.push(raw as ScheduledScan);
  }));
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return out;
}

export async function getSchedule(id: string): Promise<ScheduledScan | null> {
  const raw = await store().get(`schedule-${id}`, { type: 'json' });
  return (raw as ScheduledScan) ?? null;
}

export async function putSchedule(s: ScheduledScan): Promise<void> {
  await store().setJSON(`schedule-${s.id}`, s);
  const ids = ((await store().get(INDEX_KEY, { type: 'json' })) as string[] | null) ?? [];
  if (!ids.includes(s.id)) {
    ids.unshift(s.id);
    await store().setJSON(INDEX_KEY, ids);
  }
}

export async function deleteSchedule(id: string): Promise<void> {
  await store().delete(`schedule-${id}`);
  const ids = ((await store().get(INDEX_KEY, { type: 'json' })) as string[] | null) ?? [];
  const next = ids.filter((x) => x !== id);
  await store().setJSON(INDEX_KEY, next);
}
