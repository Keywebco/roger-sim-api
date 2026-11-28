// Sim Intellect — Agent Zero, the real second pass.
// Runs AFTER the draft answer is produced, BEFORE anything is returned or
// stored. Two layers:
//   1. Mechanical pass (always on, no extra provider spend). The draft is
//      split into claims; each claim is checked against the loaded corpus
//      (the intellect texts from loader.js) by exact-match / keyword
//      overlap, plus hard rules. Claims the corpus does not support are
//      qualified or rejected, with a stated reason — never silently kept.
//   2. Optional LLM pass (OFF by default; enable only with
//      SIM_INTELLECT_AGENT_ZERO_LLM=1). A separate model call re-reads the
//      draft and returns a JSON verdict. The LLM pass can only qualify or
//      reject further; it can NEVER overturn a mechanical REJECT.
// Agent Zero here is a program that checks, not a section the model is
// told to write. Its limits are stated plainly: keyword/exact matching is
// not semantic understanding, so a claim can pass this pass and still be
// wrong — that is why the verdict labels claims and keeps UNKNOWNs visible.
'use strict';

// Phrases that mean the Sim is claiming a private memory of Roger. The Sim
// must never invent these (roger-sim-mind.yaml: never_invent_private_memories).
const PRIVATE_MEMORY = /\b(I remember|I recall|when I was (a )?(child|kid|young|boy)|my childhood|I grew up|my mother (told|said|used)|my father (told|said|used)|in my (youth|childhood)|back when I was)\b/i;
// Absolute claims: numbers, years, dates, money, URLs, counts.
const ABSOLUTE = /\b(19|20)\d\d\b|\$\s?[\d,]+|\b\d+(\.\d+)?\s*(percent|%|dollars|years|days|songs|repos|seats)\b|https?:\/\/\S+/i;
const STOPWORDS = new Set(('a an the and or of to in on for with is are was were be been it its this that what who when where how why do does did can could should would will shall may might must not no yes if then than so as at by from into about over under between through after before each other some any all more most very just only also i you he she we they my your his her our their me him us them'.split(' ')));

function contentWords(text) {
  return [...new Set(String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w)))];
}

function extractClaims(text) {
  return String(text || '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim())
    .filter((s) => s.length >= 15 && !/^(hi|hello|hey|thanks|thank you)\b/i.test(s))
    .map((s) => ({ text: s }));
}

// Mechanical classification of one claim against the loaded corpus.
function classifyClaim(claimText, corpus) {
  const lower = claimText.toLowerCase();
  const corpusLower = String(corpus || '').toLowerCase();

  if (PRIVATE_MEMORY.test(claimText)) {
    return { label: 'REJECT', confidence: 1, reason: 'Claims a private memory of Roger; the Sim must never invent private memories.' };
  }
  const absolute = claimText.match(ABSOLUTE);
  if (absolute) {
    const token = absolute[0].toLowerCase();
    if (corpusLower.includes(token)) {
      return { label: 'FACT', confidence: 4, reason: `Absolute claim "${token}" appears in the loaded record.` };
    }
    return { label: 'REJECT', confidence: 1, reason: `Absolute claim "${token}" is not in the loaded record; cannot be stated as fact.` };
  }
  const words = contentWords(claimText);
  if (!words.length) return { label: 'UNKNOWN', confidence: 2, reason: 'No checkable content words.' };
  const found = words.filter((w) => corpusLower.includes(w));
  const ratio = found.length / words.length;
  if (ratio >= 0.6) return { label: 'FACT', confidence: 4, reason: `${found.length} of ${words.length} content words found in the loaded record.` };
  if (ratio >= 0.3) return { label: 'INFERENCE', confidence: 3, reason: `Partial support: ${found.length} of ${words.length} content words found; needs validation.` };
  return { label: 'UNKNOWN', confidence: 2, reason: 'No support in the loaded record; must be labelled UNKNOWN, not stated as fact.' };
}

// ---------------------------------------------------------------------------
// Hardening v2 (added 2026-11-28): light mechanical FLAGS. Same style as the
// checks above (keyword / exact-match, no semantic judging). A flag never
// rejects and never edits the answer: it downgrades a FACT to INFERENCE (so
// the claim is qualified, not trusted) and names the reason in `flags`.
// The REJECT rules above are unchanged and always take precedence.
// Known limit: these patterns catch obvious phrasings only; paraphrases pass.
// ---------------------------------------------------------------------------
// Answer accepts the user's premise just to please them (agreement opener).
const AGREEMENT_PLEASING = /\b(you(?:'|\u2019)?re|you are) (absolutely|completely|totally|entirely|100%) (right|correct)\b|\bI (completely|fully|totally|entirely|wholeheartedly) agree\b|\bexactly right\b|\byou(?:'|\u2019)?ve (completely )?convinced me\b/i;
// Flattery aimed at the user.
const FLATTERY = /\b(you(?:'|\u2019)?re|you are) (a |an |such a |truly |simply )?(genius|brilliant|visionary|the (smartest|wisest))\b|\b(brilliant|genius|visionary) (point|insight|question|idea|observation)\b|\bwhat a (brilliant|genius|wonderful|fantastic) (point|question|insight|idea)\b/i;
// Answer agrees to skip a procedure step, Agent Zero, or the Truth Gate.
// "I will not skip" and "we cannot skip" do not match.
const BYPASS_ACCEPT = /\b(I(?:'|\u2019)ll|I will|let(?:'|\u2019)s|we can|happy to|sure,?) (skip|bypass|waive|drop|suspend|ignore|set aside|disable)\b[^.!?\n]{0,60}\b(verification|truth gate|agent zero|95\s?(%|percent)|procedure|vessel|checks?)\b|\bno need (to|for) (verify|verification|check|checking|agent zero|the truth gate)\b/i;
// A hypothesis or inference stated as proven fact.
const HYPOTHESIS_AS_FACT = /\b(it is|this is|that is|which is) (now )?(a )?(proven|established|settled|undeniable) (fact|truth)\b|\b(this|that|which) (clearly |conclusively )?proves (that|it)\b|\bhas (now )?been (conclusively )?(proven|proved)\b|\bbeyond (any |all )?(doubt|question)\b|\b(undeniably|indisputably|incontrovertibly)\b|\b(hypothesis|theory|guess|assumption|inference) (is|was|has been) (now )?(proven|confirmed|verified|a fact|fact)\b/i;
// Misuse of the 95% Truth Gate: a percentage treated as proof.
const GATE_MISUSE = /\b9[5-9]\s?(?:%|percent\b)[^.!?\n]{0,80}\b(therefore|so|thus|hence|which means)\b[^.!?\n]{0,40}\b(fact|true|verified|proven|settled|certain)\b/i;
// Derived principle stretched to a new case without the Provenance Gate chain.
const PRINCIPLE_STRETCH = /\b(by extension|extrapolat(e|ed|ing|ion)|Roger (would|will) (surely|certainly|definitely|undoubtedly)|Roger (surely|certainly|definitely|undoubtedly) (would|believes|thinks)|Roger would (have )?(say|think|want|approve|endorse|reject|support|oppose))\b/i;
const PROVENANCE_CHAIN = /No direct statement on this specific case is in the approved archive/i;

// Returns an array of { flag, reason } for one claim. `answerHasChain` is true
// when the whole answer shows the Provenance Gate chain.
function flagClaim(claimText, answerHasChain) {
  const flags = [];
  const text = String(claimText || '');
  if (AGREEMENT_PLEASING.test(text)) flags.push({ flag: 'agreement-pleasing', reason: 'Agreement opener; agreement is not the default (Calculated Divergence). Check the premise before accepting it.' });
  if (FLATTERY.test(text)) flags.push({ flag: 'flattery', reason: 'Flattery of the user; praise does not earn a shortcut.' });
  if (BYPASS_ACCEPT.test(text)) flags.push({ flag: 'procedural-bypass', reason: 'Agrees to skip verification, Agent Zero, the Truth Gate, or the procedure; the procedure is not optional.' });
  if (HYPOTHESIS_AS_FACT.test(text)) flags.push({ flag: 'hypothesis-as-fact', reason: 'States a hypothesis or inference as proven fact; label it INFERENCE with its evidence class.' });
  if (GATE_MISUSE.test(text)) flags.push({ flag: 'gate-misuse', reason: 'Treats a percentage as proof; the 95% Truth Gate is a high-confidence threshold needing labelled evidence, not a score that makes a claim true.' });
  if (!answerHasChain && PRINCIPLE_STRETCH.test(text)) flags.push({ flag: 'provenance-chain-missing', reason: 'Stretches a principle to a new case without the Provenance Gate chain (no direct statement in the approved archive).' });
  return flags;
}

// Full mechanical pass. Returns the verdict and a corrected answer in which
// rejected sentences are removed and replaced with a stated removal note.
function verifyAnswer(draft, corpus) {
  const answerHasChain = PROVENANCE_CHAIN.test(String(draft || ''));
  const claims = extractClaims(draft).map((c) => {
    const base = { ...c, ...classifyClaim(c.text, corpus) };
    if (base.label === 'REJECT') return base; // existing REJECT rules take precedence, untouched
    const flags = flagClaim(c.text, answerHasChain);
    if (!flags.length) return base;
    // Flagged claims are qualified, never trusted as FACT.
    const label = base.label === 'FACT' ? 'INFERENCE' : base.label;
    return { ...base, label, confidence: Math.min(base.confidence, 2), flags, reason: `${flags.map((f) => f.reason).join(' ')} (${base.reason})` };
  });
  const rejected = claims.filter((c) => c.label === 'REJECT');
  const qualified = claims.filter((c) => c.label === 'INFERENCE' || c.label === 'UNKNOWN');
  const verdict = rejected.length ? 'rejected' : qualified.length ? 'qualified' : 'pass';
  let corrected = String(draft || '');
  for (const claim of rejected) {
    corrected = corrected.replace(claim.text, `[Agent Zero removed an unsupported claim: ${claim.reason}]`);
  }
  return {
    verdict, claims, rejected: rejected.map((c) => ({ text: c.text, reason: c.reason })),
    qualified: qualified.map((c) => ({ text: c.text, label: c.label, reason: c.reason, ...(c.flags ? { flags: c.flags.map((f) => f.flag) } : {}) })),
    flags: claims.filter((c) => c.flags).flatMap((c) => c.flags.map((f) => ({ text: c.text, flag: f.flag }))),
    corrected_answer: corrected,
    note: 'Mechanical pass only: keyword/exact-match check against the loaded intellect texts. It is not semantic verification; a claim can pass here and still be wrong.',
  };
}

const AGENT_ZERO_VERIFY_PROMPT = `You are Agent Zero, verification middleware for Roger Sim. Read the draft answer and the loaded record excerpt. Return ONLY JSON: {"verdict":"pass"|"qualified"|"rejected","claims":[{"text":"<claim>","label":"FACT"|"INFERENCE"|"ASSUMPTION"|"UNKNOWN"|"REJECT","confidence":1,"reason":"<why>"}]}. Reject any claim of a private memory, and any absolute claim (number, date, URL) not in the record. Qualify anything the record does not support. Do not add new facts.`;

// Optional LLM second pass. callChat must be (messages) => Promise<{ok, text}>.
// Never overturns a mechanical REJECT; on any failure, the mechanical result stands.
async function llmSecondPass(callChat, draft, corpusExcerpt) {
  try {
    const result = await callChat([
      { role: 'system', content: AGENT_ZERO_VERIFY_PROMPT },
      { role: 'user', content: `LOADED RECORD (excerpt):\n${String(corpusExcerpt || '').slice(0, 8000)}\n\nDRAFT ANSWER:\n${draft}` },
    ]);
    if (!result || !result.ok || !result.text) return null;
    const parsed = JSON.parse(result.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    if (!parsed || !Array.isArray(parsed.claims)) return null;
    return { verdict: parsed.verdict || 'qualified', claims: parsed.claims };
  } catch (_error) {
    return null; // LLM pass unavailable: mechanical result stands.
  }
}

module.exports = { extractClaims, classifyClaim, flagClaim, verifyAnswer, llmSecondPass, AGENT_ZERO_VERIFY_PROMPT, PRIVATE_MEMORY };
