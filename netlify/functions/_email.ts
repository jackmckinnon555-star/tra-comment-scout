import type { ScoredComment } from '../../shared/types.js';

// Resend transactional email — REST-only, no SDK needed. Free tier: 100/day,
// 3k/month. Sign up at https://resend.com → API keys. The "from" address must
// be on a verified domain (or use the onboarding sandbox 'contact1@example.com'
// for the first few sends while you wait on DNS verification).

const ENDPOINT = 'https://api.resend.com/emails';

export interface SendDigestParams {
  to: string[];
  channelLabel: string;       // "TRA YouTube" / "TRA LinkedIn (3 posts)"
  scanId: string;
  appOrigin: string;          // e.g. https://your-site.netlify.app
  comments: ScoredComment[];  // already filtered to ≥ threshold + sorted desc
  threshold: number;
}

export interface SendDigestResult {
  ok: boolean;
  status: number;
  error?: string;
  id?: string;
}

export async function sendDigestEmail(p: SendDigestParams): Promise<SendDigestResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, status: 0, error: 'RESEND_API_KEY not set' };
  if (p.to.length === 0) return { ok: false, status: 0, error: 'no recipients' };

  const from = process.env.EMAIL_FROM ?? 'TRA Comment Scout <contact1@example.com>';
  const subject = `${p.comments.length} new investment-interested comment${p.comments.length === 1 ? '' : 's'} — ${p.channelLabel}`;
  const html = buildHtml(p);
  const text = buildText(p);

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: p.to, subject, html, text }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: body.slice(0, 300) };
    }
    const data = await res.json().catch(() => ({})) as { id?: string };
    return { ok: true, status: res.status, id: data.id };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  }
}

function buildText(p: SendDigestParams): string {
  const lines: string[] = [
    `TRA Comment Scout — ${p.comments.length} new comment(s) at score ≥ ${p.threshold}`,
    `Source: ${p.channelLabel}`,
    `View in app: ${p.appOrigin}/?scan=${encodeURIComponent(p.scanId)}`,
    '',
  ];
  for (const c of p.comments.slice(0, 25)) {
    lines.push(
      `[${c.score}] @${c.author} (${c.source})`,
      `  ${c.text.slice(0, 280)}`,
      `  ${c.permalink}`,
      `  intent: ${c.intentTags.join(', ') || '—'}`,
      '',
    );
  }
  return lines.join('\n');
}

function buildHtml(p: SendDigestParams): string {
  const items = p.comments.slice(0, 25).map((c) => `
    <tr>
      <td style="vertical-align:top;padding:14px 12px;border-bottom:1px solid #E3DED6;width:64px;">
        <div style="display:inline-block;background:${c.score >= 80 ? '#0B2A4A' : '#C7A35A33'};color:${c.score >= 80 ? '#fff' : '#121212'};padding:4px 10px;border-radius:6px;font-weight:600;font-size:14px;">${c.score}</div>
      </td>
      <td style="vertical-align:top;padding:14px 12px;border-bottom:1px solid #E3DED6;">
        <div style="font-weight:600;color:#121212;">@${escapeHtml(c.author)} <span style="font-weight:400;color:#4A4A4A;font-size:12px;">· ${c.source} · ${new Date(c.publishedAt).toLocaleDateString()}</span></div>
        <div style="margin-top:6px;color:#121212;white-space:pre-wrap;">${escapeHtml(c.text.slice(0, 600))}</div>
        <div style="margin-top:8px;font-size:12px;color:#4A4A4A;">
          ${c.intentTags.map((t) => `<span style="display:inline-block;background:#0B2A4A1A;color:#0B2A4A;padding:2px 8px;border-radius:999px;margin-right:4px;">${t.replace(/_/g, ' ')}</span>`).join('')}
        </div>
        <div style="margin-top:8px;font-size:12px;color:#4A4A4A;">
          <em>${escapeHtml(c.reason).slice(0, 200)}</em>
          · <a href="${escapeAttr(c.permalink)}" style="color:#0B2A4A;">on "${escapeHtml(c.containerTitle.slice(0, 60))}"</a>
        </div>
      </td>
    </tr>
  `).join('');

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>TRA Comment Scout digest</title></head>
<body style="margin:0;background:#F6F4EF;font-family:'IBM Plex Sans',Inter,system-ui,sans-serif;color:#121212;">
  <div style="max-width:680px;margin:0 auto;padding:28px 20px;">
    <h1 style="font-size:22px;margin:0 0 4px;">${p.comments.length} new investment-interested comment${p.comments.length === 1 ? '' : 's'}</h1>
    <p style="margin:0 0 16px;color:#4A4A4A;">From <strong>${escapeHtml(p.channelLabel)}</strong> · score ≥ ${p.threshold}</p>
    <p style="margin:0 0 24px;"><a href="${escapeAttr(p.appOrigin)}" style="color:#0B2A4A;font-weight:600;">Open Comment Scout →</a></p>
    <table cellspacing="0" cellpadding="0" style="width:100%;border:1px solid #E3DED6;border-radius:8px;background:#fff;border-collapse:separate;border-spacing:0;overflow:hidden;">
      ${items}
    </table>
    <p style="margin:18px 0 0;font-size:12px;color:#4A4A4A;">
      Sent by TRA Comment Scout · ${p.comments.length > 25 ? `Showing the top 25 of ${p.comments.length}. ` : ''}
      Pause this schedule from the app to stop receiving these.
    </p>
  </div>
</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
function escapeAttr(s: string): string { return escapeHtml(s); }
