import Anthropic from '@anthropic-ai/sdk';
import { llmBatchResponseSchema } from '../../../shared/schemas.js';
import type { IntentTag, RawComment } from '../../../shared/types.js';
import { chunk } from '../util.js';

// Multi-provider classifier. Picks the first configured provider in priority
// order so the user can start free and upgrade later:
//   1. Anthropic Claude Haiku 4.5 — highest quality, paid (~$0.001/comment)
//   2. Gemini 2.5 Flash         — free tier 250 RPD, 250k TPM, JSON mode
//   3. Groq Llama 3.3 70B       — free tier 30 RPM, 14.4k RPD, fastest
//
// Each provider returns the same `ClassifierResult` shape so the pipeline
// doesn't care which one ran.

const ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';
const GEMINI_MODEL = 'gemini-2.5-flash';
const GROQ_MODEL = 'llama-3.3-70b-versatile';

const BATCH_SIZE = 20;

const SYSTEM_PROMPT = `You score YouTube and LinkedIn comments on Track Record Assets' channels for INVESTMENT INTEREST.

Track Record Assets is a multifamily real-estate syndication firm. They take capital from accredited investors and place it into apartment complexes. The Investor Relations team uses your output to prioritize which commenters to reach out to.

For each comment, return a score 0-100:
  90-100: explicit, actionable interest. Wants to invest, asks for the minimum, requests a call, identifies as accredited, asks to join deal flow.
  60-89:  clear interest but exploratory. Asking how it works, eligibility questions, comparing alternatives, asking about returns/structure.
  30-59:  topical engagement but no investment intent. Real-estate enthusiast, casual finance vocabulary, agreeing with the host.
  0-29:   not investment-related. Generic praise ("great video"), off-topic, hateful, spam.

Also tag each comment with zero or more INTENT TAGS from this exact set:
  asking_minimum          — asking about minimum investment / check size
  asking_returns          — asking about returns, IRR, cash-on-cash, cap rate
  accredited_self_id      — commenter states they ARE an accredited investor
  wants_call              — DM-me, email-me, schedule, contact, call
  wants_deal_flow         — newsletter, deal flow list, updates
  general_curiosity       — interested but vague about what they want next
  eligibility_question    — asking whether they qualify (non-accredited, jurisdictional)
  compares_alternatives   — mentions competing syndicators / REITs / platforms
  other_interest          — fallback positive signal not covered above

Rules:
- Never invent tags. If unsure, use other_interest or general_curiosity.
- A 1-2 sentence reason explaining the score. Quote the part of the comment that drove the score when possible.
- Spam, hateful, or trolling comments → score 0 with reason "spam" / "off-topic" / "trolling".
- Reply ONLY with the JSON object the user specifies. No prose, no markdown.`;

const USER_TEMPLATE = (payload: unknown[]) => `Classify these ${payload.length} comment(s). Respond with this exact JSON shape and nothing else:

{
  "classifications": [
    { "commentId": "...", "score": 0-100, "intentTags": ["..."], "reason": "..." }
  ]
}

Comments:
${JSON.stringify(payload, null, 2)}`;

export interface ClassifierResult {
  commentId: string;
  score: number;
  intentTags: IntentTag[];
  reason: string;
}

export interface ClassifyOptions {
  apiKey?: string;             // legacy — when set, forces Anthropic. Pipeline uses `env` now.
  env?: Record<string, string | undefined>;
  onProgress?: (msg: string) => void;
}

type Provider = 'anthropic' | 'gemini' | 'groq';

function pickProvider(env: Record<string, string | undefined>): { name: Provider; model: string } | null {
  if (env.ANTHROPIC_API_KEY) return { name: 'anthropic', model: ANTHROPIC_MODEL };
  if (env.GEMINI_API_KEY)    return { name: 'gemini',    model: GEMINI_MODEL };
  if (env.GROQ_API_KEY)      return { name: 'groq',      model: GROQ_MODEL };
  return null;
}

export async function classifyComments(comments: RawComment[], opts: ClassifyOptions): Promise<Map<string, ClassifierResult>> {
  const log = opts.onProgress ?? (() => {});
  const results = new Map<string, ClassifierResult>();

  // Build the env view. The pipeline passes `env`; the older signature passed
  // `apiKey` as a shortcut for ANTHROPIC_API_KEY. Honor both.
  const env: Record<string, string | undefined> = { ...(opts.env ?? {}) };
  if (opts.apiKey && !env.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = opts.apiKey;

  const provider = pickProvider(env);
  if (!provider) {
    log('  no LLM provider configured (ANTHROPIC_API_KEY / GEMINI_API_KEY / GROQ_API_KEY); falling back to neutral scores');
    for (const c of comments) results.set(c.commentId, neutral(c.commentId));
    return results;
  }
  log(`classifier: ${provider.name} (${provider.model})`);

  const batches = chunk(comments, BATCH_SIZE);
  log(`classifying ${comments.length} comment(s) in ${batches.length} batch(es)`);

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const payload = batch.map((c) => ({
      commentId: c.commentId,
      source: c.source,
      text: c.text.slice(0, 800),
      context: c.containerTitle.slice(0, 120),
    }));
    const userMessage = USER_TEMPLATE(payload);

    try {
      const text = await callProvider(provider.name, env, userMessage);
      const parsed = parseBatch(text);
      if (!parsed) {
        log(`  batch ${i + 1}/${batches.length}: parse failure, defaulting batch to neutral`);
        for (const c of batch) results.set(c.commentId, neutral(c.commentId));
        continue;
      }
      for (const cls of parsed.classifications) results.set(cls.commentId, cls);
      for (const c of batch) if (!results.has(c.commentId)) results.set(c.commentId, neutral(c.commentId));
      log(`  batch ${i + 1}/${batches.length}: classified ${parsed.classifications.length}`);
    } catch (err) {
      log(`  batch ${i + 1}/${batches.length}: error ${(err as Error).message}`);
      for (const c of batch) results.set(c.commentId, neutral(c.commentId));
    }
  }

  return results;
}

async function callProvider(name: Provider, env: Record<string, string | undefined>, user: string): Promise<string> {
  switch (name) {
    case 'anthropic': return callAnthropic(env.ANTHROPIC_API_KEY!, user);
    case 'gemini':    return callGemini(env.GEMINI_API_KEY!.trim(), user);
    case 'groq':      return callGroq(env.GROQ_API_KEY!.trim(), user);
  }
}

async function callAnthropic(key: string, user: string): Promise<string> {
  const client = new Anthropic({ apiKey: key });
  const msg = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 2000,
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: user }],
  });
  return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

// Gemini 2.5 Flash via the REST API. Free tier handles our volume comfortably
// (250 RPD, 250k TPM). We request JSON-only output and disable "thinking"
// tokens since they're enabled by default on 2.5 and can blow our function
// budget without improving classification quality on a simple task like this.
async function callGemini(key: string, user: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${key}`;
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      maxOutputTokens: 2000,
      temperature: 0.2,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingBudget: 0 },
    },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`gemini ${res.status}: ${err.slice(0, 200)}`);
  }
  const data = await res.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
}

// Groq — OpenAI-compatible Chat Completions endpoint with JSON mode.
async function callGroq(key: string, user: string): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: GROQ_MODEL,
      max_tokens: 2000,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`groq ${res.status}: ${err.slice(0, 200)}`);
  }
  const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content ?? '';
}

function parseBatch(raw: string): { classifications: ClassifierResult[] } | null {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const slice = stripped.slice(start, end + 1);
  let json: unknown;
  try { json = JSON.parse(slice); } catch { return null; }
  const validated = llmBatchResponseSchema.safeParse(json);
  if (!validated.success) return null;
  return { classifications: validated.data.classifications };
}

function neutral(commentId: string): ClassifierResult {
  return { commentId, score: 30, intentTags: ['general_curiosity'], reason: 'classifier unavailable; defaulted to ambiguous-baseline' };
}
