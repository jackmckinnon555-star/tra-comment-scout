import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PLATFORMS } from '../../shared/tra.js';
import type { CommentSource, Scan, ScanBlob, ScanFilters } from '../../shared/types.js';
import { runPipeline } from './pipeline.js';

// Local pipeline runner — no Netlify, no Blobs. Writes out/latest-scan.json
// plus a copy to web/public/latest-scan.json so the dev SPA can preview real
// data via the "?devNoAuth=1 → Preview local scan" button.
//
// Usage:
//   npm run worker:local-scan -- --platforms=youtube,instagram --maxPosts=3 --maxComments=50

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
}

async function main() {
  const dotenv = await import('dotenv');
  dotenv.config();

  const platformsArg = arg('platforms', 'youtube');
  const platforms = (platformsArg ?? '').split(',').map((s) => s.trim()).filter(Boolean) as CommentSource[];
  for (const p of platforms) {
    if (!PLATFORMS.includes(p as never)) {
      console.error(`unknown platform "${p}". valid: ${PLATFORMS.join(', ')}`);
      process.exit(1);
    }
  }

  const filters: ScanFilters = {
    platforms,
    maxPostsPerPlatform: Number(arg('maxPosts', '5')),
    maxCommentsPerPost: Number(arg('maxComments', '100')),
    includeReplies: arg('replies', 'false') === 'true',
    skipSeen: arg('skipSeen', 'false') === 'true',
  };

  const scanId = randomUUID();
  const startedAt = new Date();
  console.error(`[scan ${scanId}] platforms=${platforms.join('+')} maxPosts=${filters.maxPostsPerPlatform} maxComments=${filters.maxCommentsPerPost}`);

  const result = await runPipeline(filters, process.env as Record<string, string | undefined>, {
    onProgress: (msg) => console.error('[scan]', msg),
  });

  const scan: Scan = {
    id: scanId,
    createdAt: startedAt.toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'complete',
    filters,
    resolvedChannelId: result.channelId,
    resolvedChannelTitle: result.channelTitle,
    counts: result.counts,
    sourceErrors: result.sourceErrors,
    errorMessage: null,
  };

  const blob: ScanBlob = { scan, comments: result.comments };
  const outDir = path.resolve(process.cwd(), 'out');
  await mkdir(outDir, { recursive: true });
  const payload = JSON.stringify(blob, null, 2);
  const ts = startedAt.toISOString().replace(/[:.]/g, '-');
  await writeFile(path.join(outDir, `scan-${ts}.json`), payload);
  await writeFile(path.join(outDir, 'latest-scan.json'), payload);

  try {
    const webPublic = path.resolve(process.cwd(), '..', 'web', 'public');
    await mkdir(webPublic, { recursive: true });
    await writeFile(path.join(webPublic, 'latest-scan.json'), payload);
  } catch (err) {
    console.error('[scan] could not write web/public/latest-scan.json:', (err as Error).message);
  }

  console.error(`\n[scan ${scanId}] done. counts:`, result.counts);
  if (Object.keys(result.sourceErrors).length > 0) {
    console.error('sourceErrors:', result.sourceErrors);
  }
  console.error(`\nTop 15 by interest score:`);
  for (const c of result.comments.slice(0, 15)) {
    console.error(`  ${String(c.score).padStart(3)}  [${c.source}/${c.bucket}]  @${c.author}: ${c.text.slice(0, 100)}`);
  }
}

main().catch((err) => {
  console.error('[scan] FATAL:', err);
  process.exit(1);
});
