import type { Config } from '@netlify/functions';
import type { Scan } from '../../shared/types.js';
import { addScanToIndex, putScan } from './_blobs.js';
import { listSchedules, putSchedule } from './_schedule.js';
import { bgAuthHeaders } from './_shared.js';

// Daily scheduled scan. Fires for every enabled schedule, kicks off the same
// background pipeline used by manual scans, and stamps lastRunAt/lastScanId
// so the SPA can show "ran today / X new flagged".
//
// Each schedule's filters get `skipSeen: true` so the worker only classifies
// NEW comments since the prior scan — keeps Claude spend predictable.

export const config: Config = {
  // Once per day at 13:00 UTC (~6 AM Pacific). Netlify accepts standard cron.
  schedule: '0 13 * * *',
};

export default async (req: Request) => {
  // Netlify invokes scheduled functions without our BG token. We accept both
  // a header from the platform AND manual invocation with the BG token for
  // dev testing.
  const schedules = await listSchedules();
  const enabled = schedules.filter((s) => s.enabled);
  console.log(`[scheduled-scan] firing for ${enabled.length} schedule(s)`);

  const origin = new URL(req.url).origin;

  for (const s of enabled) {
    try {
      const now = new Date().toISOString();
      const scan: Scan = {
        id: crypto.randomUUID(),
        createdAt: now,
        updatedAt: now,
        status: 'queued',
        // Force skipSeen on scheduled runs — that's the whole point.
        filters: { ...s.filters, skipSeen: true },
        resolvedChannelId: null,
        resolvedChannelTitle: null,
        counts: {
          youtube: 0, linkedin: 0, instagram: 0, tiktok: 0, twitter: 0, facebook: 0,
          rawComments: 0, newComments: 0, strongMatches: 0, ambiguous: 0, classified: 0, flagged: 0,
        },
        scheduled: true,
        errorMessage: null,
      };
      await putScan({ scan, comments: [] });
      await addScanToIndex(scan.id);

      const bgUrl = `${origin}/.netlify/functions/scan-background`;
      const res = await fetch(bgUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bgAuthHeaders() },
        body: JSON.stringify({ scanId: scan.id, scheduleId: s.id }),
      });
      if (!res.ok && res.status !== 202) {
        console.error(`[scheduled-scan] dispatch failed for schedule ${s.id}: ${res.status}`);
        continue;
      }
      await putSchedule({ ...s, lastRunAt: now, lastScanId: scan.id });
      console.log(`[scheduled-scan] dispatched scan ${scan.id} for schedule "${s.label}"`);
    } catch (err) {
      console.error(`[scheduled-scan] schedule ${s.id} errored:`, err);
    }
  }

  return new Response(JSON.stringify({ fired: enabled.length }), { status: 200, headers: { 'content-type': 'application/json' } });
};
