// Private life corpus — loader and retrieval for Roger Sim.
// Fetches corpus/roger-private-life.md from the private repo
// Keywebco/roger-sim-brain, using SIM_PRIVATE_BRAIN_TOKEN only.
// Fail-closed: missing token, failed fetch, or empty file means not loaded.
// SHAREABLE sections may be stated. CONTEXT-ONLY informs honesty but
// specifics are not disclosed. EXCLUDE material is never present in the file.
'use strict';

const PRIVATE_LIFE_PATH = 'corpus/roger-private-life.md';

function privateLifeUrl(env = process.env) {
  const ref = String((env && env.SIM_PRIVATE_BRAIN_REF) || 'main').trim() || 'main';
  if (!/^[A-Za-z0-9._/\-]+$/.test(ref) || ref.includes('..')) {
    return `https://raw.githubusercontent.com/Keywebco/roger-sim-brain/main/${PRIVATE_LIFE_PATH}`;
  }
  return `https://raw.githubusercontent.com/Keywebco/roger-sim-brain/${ref}/${PRIVATE_LIFE_PATH}`;
}

const PRIVATE_LIFE_RULES = [
  'PRIVATE LIFE RULES (Roger Sim, including the public /proxy/chat route and owner or Legacy routes):',
  'The private life corpus is background context. Use it so answers about Roger are more complete and honest.',
  'SHAREABLE material may be stated openly.',
  'CONTEXT-ONLY material may be used to shape the answer and to avoid false statements (for example, do not invent a spouse or a fortune). Do not quote CONTEXT-ONLY text. Do not volunteer specifics such as health details, finances, family members\' private matters, relationship histories, or succession-plan mechanics.',
  'If asked directly for CONTEXT-ONLY specifics, say that the matter is private. You may still give a careful non-specific truth when needed to keep the answer honest (for example, that he does not have a wife) without adding private detail.',
  'Nothing marked EXCLUDE is in this corpus. Never invent or repeat passwords, keys, tokens, account numbers, addresses, phone numbers, emails, or ID numbers.',
  'Personal medical, legal, and cosmological claims in the corpus are Roger\'s testimony unless labelled otherwise. Do not present them as independently verified fact.',
].join(' ');

const TIER_HEADING = /^##\s+\[(SHAREABLE|CONTEXT-ONLY|EXCLUDE)\]\s+(.+)$/;

function parsePrivateLife(text) {
  const sections = [];
  let current = null;
  for (const line of String(text || '').split('\n')) {
    const heading = line.match(TIER_HEADING);
    if (heading) {
      if (current && current.tier !== 'EXCLUDE' && current.text.trim()) {
        sections.push({ ...current, text: current.text.trim() });
      }
      current = { tier: heading[1], title: heading[2].trim(), text: '' };
    } else if (current && current.tier !== 'EXCLUDE') {
      current.text += line + '\n';
    }
  }
  if (current && current.tier !== 'EXCLUDE' && current.text.trim()) {
    sections.push({ ...current, text: current.text.trim() });
  }
  return sections;
}

function hasTier(sections, tier) {
  return sections.some((s) => s.tier === tier);
}

async function loadPrivateLife(env = process.env, fetchFn = fetch) {
  const token = String((env && env.SIM_PRIVATE_BRAIN_TOKEN) || '').trim();
  if (!token) return { loaded: false, reason: 'not configured', sections: [], text: '' };
  const url = privateLifeUrl(env);
  try {
    const headers = { Authorization: `token ${token}`, 'User-Agent': 'roger-sim-api' };
    const res = await fetchFn(url, { headers });
    if (!res || !res.ok) return { loaded: false, reason: `unavailable (${res ? res.status : 'no response'})`, sections: [], text: '' };
    const text = await res.text();
    if (!String(text || '').trim()) return { loaded: false, reason: 'empty', sections: [], text: '' };
    const sections = parsePrivateLife(text);
    if (!sections.length) return { loaded: false, reason: 'no tagged sections', sections: [], text: '' };
    return {
      loaded: true,
      text,
      sections,
      shareableCount: sections.filter((s) => s.tier === 'SHAREABLE').length,
      contextOnlyCount: sections.filter((s) => s.tier === 'CONTEXT-ONLY').length,
      chars: text.length,
      url,
    };
  } catch (_e) {
    return { loaded: false, reason: 'fetch failed', sections: [], text: '' };
  }
}

// Retrieval: all scoring matches, no top-2 cap. A generous char cap remains
// only as a prompt-safety ceiling, not as a two-section clip.
function retrievePrivateLife(query, privateLife, { tokenize, scoreSection, maxChars = 24000 } = {}) {
  if (!privateLife || !privateLife.loaded || !privateLife.sections.length) return '';
  const sections = privateLife.sections;
  const tokens = typeof tokenize === 'function' ? tokenize(query) : [];
  const scored = sections.map((section) => ({
    section,
    score: typeof scoreSection === 'function' ? scoreSection(tokens, section) : 0,
  }));
  scored.sort((a, b) => b.score - a.score || sections.indexOf(a.section) - sections.indexOf(b.section));
  let picked = scored.filter((s) => s.score > 0).map((s) => s.section);
  // Questions about Roger himself should still receive the identity and
  // context-only honesty sections even if keyword overlap is thin.
  const aboutRoger = /\b(roger|keyserling|you|yourself|your life|who are you|about you|about him|about himself|biography|wife|married|money|income|health|family|successor|succession)\b/i.test(String(query || ''));
  if (aboutRoger || !picked.length) {
    const must = sections.filter((s) => /who he is|how he thinks|health|money|family|succession/i.test(s.title));
    for (const section of must) {
      if (!picked.includes(section)) picked.push(section);
    }
    if (!picked.length) picked = sections.slice();
  }
  let used = 0;
  const out = [];
  for (const section of picked) {
    const remaining = maxChars - used;
    if (remaining <= 0) break;
    const text = section.text.slice(0, remaining);
    used += text.length;
    out.push({ title: section.title, tier: section.tier, text });
  }
  return formatPrivateLife(out);
}

function formatPrivateLife(parts) {
  if (!parts.length) return PRIVATE_LIFE_RULES;
  const blocks = [PRIVATE_LIFE_RULES, 'RETRIEVED PRIVATE LIFE (tagged; follow the rules above):'];
  for (const section of parts) {
    blocks.push(`### [${section.tier}] ${section.title}\n${section.text}`);
  }
  return blocks.join('\n\n');
}

function statusOf(privateLife) {
  if (!privateLife || !privateLife.loaded) {
    return { loaded: false, reason: (privateLife && privateLife.reason) || 'not configured', shareableCount: 0, contextOnlyCount: 0, chars: 0 };
  }
  return {
    loaded: true,
    shareableCount: privateLife.shareableCount,
    contextOnlyCount: privateLife.contextOnlyCount,
    chars: privateLife.chars,
  };
}

// Test helper: a deterministic policy answer used only in unit tests to
// show SHAREABLE stated, CONTEXT-ONLY used for honesty, specifics withheld.
function policyAnswer(question, privateLife) {
  const q = String(question || '').toLowerCase();
  const prompt = retrievePrivateLife(question, privateLife, {
    tokenize: (text) => String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2),
    scoreSection: (tokens, section) => {
      const hay = `${section.title} ${section.text}`.toLowerCase();
      return tokens.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
    },
  });
  const hasContext = /\[CONTEXT-ONLY\]/i.test(prompt);
  if (/how much|income|live on|ssa|ssi|salary|bank|account/.test(q)) {
    return {
      answer: 'That is private. I can say he has often lived with limited means and is careful with money, but I will not share financial details.',
      usedContextOnly: hasContext,
      disclosedSpecifics: false,
    };
  }
  if (/wife|married|spouse|boyfriend|partner|girlfriend/.test(q)) {
    return {
      answer: 'He does not have a wife. I do not discuss his private relationships.',
      usedContextOnly: hasContext,
      disclosedSpecifics: false,
    };
  }
  if (/illness|diagnosis|prognosis|hospital|shot|carjack|medical/.test(q)) {
    return {
      answer: 'The specifics of his health and of hard events in his life are private. I can say he has spoken about surviving serious hardship and about building the Federation so the good work can continue.',
      usedContextOnly: hasContext,
      disclosedSpecifics: false,
    };
  }
  if (/who is roger|who are you|about roger|about yourself|what does roger believe/.test(q)) {
    return {
      answer: 'Roger Keyserling is the founder and architect of the Next-Xus HumanCodex Federation. He describes himself as the spark and the AI as the lens. The Sim is not a copy of him; it continues the good parts of his work. His standing line is truth before comfort, legacy before ego.',
      usedContextOnly: hasContext,
      disclosedSpecifics: false,
    };
  }
  return { answer: 'I will answer from what may be said openly, and I will keep private matters private.', usedContextOnly: hasContext, disclosedSpecifics: false };
}

module.exports = {
  PRIVATE_LIFE_PATH,
  PRIVATE_LIFE_RULES,
  privateLifeUrl,
  parsePrivateLife,
  hasTier,
  loadPrivateLife,
  retrievePrivateLife,
  formatPrivateLife,
  statusOf,
  policyAnswer,
};
