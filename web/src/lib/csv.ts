import type { ScoredComment } from '../../../shared/types.js';

function escape(v: unknown): string {
  const s = v == null ? '' : String(v);
  if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function commentsToCsv(rows: ScoredComment[]): string {
  const headers = [
    'score', 'source', 'bucket', 'intentTags', 'author', 'text', 'containerTitle',
    'publishedAt', 'likeCount', 'permalink', 'matchedKeywords', 'reason', 'classifiedBy',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.score,
      r.source,
      r.bucket,
      r.intentTags.join('|'),
      r.author,
      r.text,
      r.containerTitle,
      r.publishedAt,
      r.likeCount,
      r.permalink,
      r.matchedKeywords.join('|'),
      r.reason,
      r.classifiedBy,
    ].map(escape).join(','));
  }
  return lines.join('\n');
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
