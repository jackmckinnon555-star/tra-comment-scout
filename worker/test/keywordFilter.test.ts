import { classifyKeywords } from '../src/scoring/keywordFilter.js';

interface Case {
  text: string;
  expectedBucket: 'strong' | 'ambiguous' | 'reject';
  note?: string;
}

const cases: Case[] = [
  // STRONG — should auto-flag, never reach the LLM
  { text: "I'm an accredited investor — how do I get involved?", expectedBucket: 'strong' },
  { text: "What's the minimum investment for one of these deals?",  expectedBucket: 'strong' },
  { text: "Can I invest as a non-US LP? DM me please.",              expectedBucket: 'strong' },
  { text: "Add me to your deal flow list.",                         expectedBucket: 'strong' },
  { text: "How do I invest with you guys?",                         expectedBucket: 'strong' },

  // AMBIGUOUS — finance vocabulary, but unclear intent → LLM
  { text: "What kind of cash on cash returns are you targeting on this one?", expectedBucket: 'ambiguous' },
  { text: "Curious about multifamily syndications in this market.", expectedBucket: 'ambiguous' },
  { text: "Do I need to be accredited?",                            expectedBucket: 'ambiguous' },
  { text: "How does this compare to CrowdStreet or Fundrise?",      expectedBucket: 'ambiguous' },
  { text: "Interesting, I've been thinking about passive investing lately.", expectedBucket: 'ambiguous' },

  // REJECT — no finance signal at all
  { text: "Great video, love the production quality!",              expectedBucket: 'reject' },
  { text: "First!",                                                 expectedBucket: 'reject' },
  { text: "The thumbnail is misleading, click-bait garbage.",       expectedBucket: 'reject' },
  { text: "Where did you film this? The lighting looks awesome.",   expectedBucket: 'reject' },
  { text: "I disagree with your take on cap rates not really moving.", expectedBucket: 'ambiguous', note: '"cap rates" matches ambiguous — acceptable' },
];

let pass = 0;
let fail = 0;
const failures: string[] = [];

for (const c of cases) {
  const res = classifyKeywords(c.text);
  if (res.bucket === c.expectedBucket) {
    pass++;
    console.log(`  PASS  [${res.bucket.padEnd(9)}]  ${c.text.slice(0, 70)}`);
  } else {
    fail++;
    const msg = `  FAIL  expected=${c.expectedBucket}  got=${res.bucket}  matched=${res.matchedKeywords.join(',')}  text="${c.text}"`;
    failures.push(msg);
    console.log(msg);
  }
}

console.log(`\n${pass}/${pass + fail} passed`);
if (fail > 0) {
  console.error('\nFailures:');
  failures.forEach((f) => console.error(f));
  process.exit(1);
}
