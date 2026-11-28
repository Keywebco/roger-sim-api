// Sim Intellect tests — run with `npm test` (node --test test/server.test.js
// is the package script; this file is test/sim-intellect.test.js and is run
// by `node --test test/`). No provider keys, no network: every fetch is stubbed.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const loader = require('../sim-intellect/loader');
const agentZero = require('../sim-intellect/agent-zero');
const simMemory = require('../sim-intellect/memory');

const WORK = path.join(__dirname, 'fixtures');
function fixture(name) {
  return fs.readFileSync(path.join(WORK, `fixtures-${name}`), 'utf8');
}

// Stub fetch that serves the local fixture files for the loader's URLs.
function stubFetch(map) {
  return async (url) => {
    const text = map[url];
    if (text === undefined) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => text };
  };
}
const FIXTURE_MAP = {
  'https://raw.githubusercontent.com/Keywebco/sovereign-knowledge-os/main/knowledge/humancodex/HUMANCODEX-CORE.md': fixture('HUMANCODEX-CORE.md'),
  'https://raw.githubusercontent.com/Keywebco/sovereign-knowledge-os/main/knowledge/echo-core.md': fixture('echo-core.md'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/roger-sim-mind.yaml': fixture('roger-sim-mind.yaml'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/memory-log.yaml': fixture('memory-log.yaml'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/memory-loop-schema.yaml': fixture('memory-loop-schema.yaml'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/SYSTEM_PROMPT_FRAGMENT.md': fixture('SYSTEM_PROMPT_FRAGMENT.md'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/AGENT_ZERO_SUBCONSCIOUS.md': fixture('AGENT_ZERO_SUBCONSCIOUS.md'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/README.md': fixture('nextxus-yaml-README.md'),
  'https://raw.githubusercontent.com/Keywebco/nextxus-yaml/main/source/roger-sim/mind/INDEX.md': fixture('INDEX.md'),
};

test('loader: loads all three parts in order, from the fixtures', async () => {
  const intellect = await loader.loadIntellect({ fetchFn: stubFetch(FIXTURE_MAP), coreText: fixture('CORE.md') });
  assert.equal(intellect.loaded, true);
  assert.equal(intellect.parts[1], true);
  assert.equal(intellect.parts[2], true);
  assert.equal(intellect.parts[3], true);
  assert.equal(intellect.sources.filter((s) => s.ok).length, 10);
  assert.ok(intellect.prompt.indexOf('Immutable HumanCodex core') >= 0 && intellect.prompt.indexOf('Immutable HumanCodex core') < intellect.prompt.indexOf('Echo Core 64'));
  assert.ok(intellect.prompt.includes('FACT, INFERENCE, ASSUMPTION, and UNKNOWN'));
  assert.equal(intellect.sources.filter((s) => !s.ok).length, 0);
  // Loader order: Echo Core first, then the mind, then the procedure.
  const echoAt = intellect.prompt.indexOf('Echo Core 64');
  const mindAt = intellect.prompt.indexOf('Roger Sim mind');
  const procAt = intellect.prompt.indexOf('EchoCore Protocol v3.7');
  assert.ok(echoAt >= 0 && mindAt > echoAt && procAt > mindAt);
  assert.ok(intellect.prompt.includes('Hollow State'));
  assert.ok(intellect.prompt.includes('Truth Before Comfort'));
  assert.ok(intellect.promptChars > 10000 && intellect.promptChars <= loader.MAX_PROMPT_CHARS);
});

test('loader: a failed source is listed, not fatal; both Part 1+2 failing means unavailable', async () => {
  const partial = await loader.loadIntellect({ fetchFn: stubFetch({}) });
  assert.equal(partial.loaded, false); // only the local procedure loaded
  assert.equal(partial.sources.filter((s) => !s.ok).length, 8);
  assert.equal(loader.statusOf(partial).sources.length, 10);
  // The HumanCodex rulebook falls back to the bundled copy when the fetch fails.
  const codex = partial.sources.find((s) => s.id === 'humancodex-core');
  assert.equal(codex.ok, true);
  assert.match(codex.error, /bundled copy used/);
  assert.ok(partial.prompt.includes('HUMANCODEX CORE'));
  assert.equal(loader.statusOf(null).loaded, false);
});

test('loader: query finds the loaded slice by keyword', async () => {
  const intellect = await loader.loadIntellect({ fetchFn: stubFetch(FIXTURE_MAP) });
  const result = intellect.query('What is the Keyserling Procedure for answering?');
  assert.ok(result.matches.length > 0);
  assert.ok(result.matches[0].lines.some((l) => /keyserling/i.test(l.line)));
  assert.deepEqual(intellect.query('').matches, []);
});

test('agent zero: a supported fact passes', () => {
  const corpus = 'Truth Before Comfort is a core priority. Legacy Before Ego. The Roger Sim mind is version 1.1.0.';
  const result = agentZero.verifyAnswer('Truth Before Comfort is a core priority.', corpus);
  assert.equal(result.verdict, 'pass');
  assert.equal(result.claims[0].label, 'FACT');
});

test('agent zero: an invented private memory is rejected', () => {
  const corpus = 'Truth Before Comfort. The Roger Sim mind is version 1.1.0.';
  const result = agentZero.verifyAnswer('I remember when I was a child, my mother told me to build the Federation.', corpus);
  assert.equal(result.verdict, 'rejected');
  assert.equal(result.rejected.length, 1);
  assert.ok(result.corrected_answer.includes('Agent Zero removed'));
  assert.ok(!result.corrected_answer.includes('I remember when I was a child'));
});

test('agent zero: an absolute claim not in the record is rejected; a supported one passes', () => {
  const corpus = 'The player has 86 songs. The Federation has 12 Senate seats.';
  const bad = agentZero.verifyAnswer('The player has 94 songs today.', corpus);
  assert.equal(bad.verdict, 'rejected');
  const good = agentZero.verifyAnswer('The player has 86 songs.', corpus);
  assert.equal(good.verdict, 'pass');
});

test('agent zero: an unsupported claim is labelled UNKNOWN, not stated as fact', () => {
  const corpus = 'Truth Before Comfort. Legacy Before Ego.';
  const result = agentZero.verifyAnswer('The new satellite launches next Tuesday from the desert.', corpus);
  assert.equal(result.verdict, 'qualified');
  assert.ok(result.claims.some((c) => c.label === 'UNKNOWN'));
});

test('memory: a valid record passes and builds an append block', () => {
  const record = {
    id: 'mem-2026-11-08-001', timestamp: '2026-11-08T12:00:00Z',
    location_or_session: 'sim-intellect test', type: 'learning',
    content: 'Agent Zero mechanical pass rejects unsupported absolute claims.',
    evidence_class: 'fact', provenance: 'sim-intellect branch test',
    sensitivity: 'public', shared_to_federation: true,
  };
  assert.deepEqual(simMemory.validateMemoryRecord(record), []);
  const block = simMemory.buildYamlBlock(record);
  assert.ok(block.includes('mem-2026-11-08-001'));
  assert.ok(block.includes('shared_to_federation: true'));
  const outbox = simMemory.createOutbox();
  outbox.add(record);
  assert.equal(outbox.size(), 1);
  assert.equal(outbox.list()[0].id, 'mem-2026-11-08-001');
});

test('memory: Agent Zero storage checks reject bad records', () => {
  const base = {
    id: 'mem-2026-11-08-002', timestamp: '2026-11-08T12:00:00Z',
    location_or_session: 'test', type: 'learning', content: 'A test note.',
    evidence_class: 'fact', provenance: 'test', sensitivity: 'public', shared_to_federation: false,
  };
  assert.ok(simMemory.validateMemoryRecord({ ...base, evidence_class: 'guess' }).length > 0);
  assert.ok(simMemory.validateMemoryRecord({ ...base, evidence_class: 'inference', shared_to_federation: true }).length > 0, 'inference may not be shared');
  assert.ok(simMemory.validateMemoryRecord({ ...base, sensitivity: 'private', shared_to_federation: true }).length > 0, 'private may not be shared');
  assert.ok(simMemory.validateMemoryRecord({ ...base, content: 'I remember when I was a child in the mountains.', evidence_class: 'fact' }).length > 0, 'invented private memory rejected');
  assert.ok(simMemory.validateMemoryRecord({ ...base, content: 'I remember when I was a child in the mountains.', evidence_class: 'roger_testimony', provenance: 'Roger, 2026-11-08' }).length === 0, 'Roger-sourced testimony passes');
});

// Server smoke test: /sim/intellect, /sim/memory, and /proxy/chat untouched.
// No provider keys are set, so chat routes answer 502/503 exactly as main does.
test('server: sim routes work and /proxy/chat is unchanged', async () => {
  const { createApp } = require('../server');
  const intellect = await loader.loadIntellect({ fetchFn: stubFetch(FIXTURE_MAP), coreText: fixture('CORE.md') });
  const state = { prompt: fixture('CORE.md'), intellect };
  const app = createApp({ env: {}, fetchFn: stubFetch(FIXTURE_MAP), state });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.status, 'online');
    assert.equal(health.sim_intellect_loaded, true);
    const status = await (await fetch(`${base}/sim/intellect`)).json();
    assert.equal(status.loaded, true);
    assert.equal(status.sources.length, 10);
    assert.ok(!JSON.stringify(status).includes('Hollow State'), 'status must not leak prompt contents');
    const badMemory = await fetch(`${base}/sim/memory`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'x' }) });
    assert.equal(badMemory.status, 400);
    const goodMemory = await fetch(`${base}/sim/memory`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'mem-2026-11-08-001', timestamp: '2026-11-08T12:00:00Z', location_or_session: 'test', type: 'learning', content: 'Agent Zero test.', evidence_class: 'fact', provenance: 'test', sensitivity: 'public', shared_to_federation: true }) });
    assert.equal(goodMemory.status, 200);
    const queued = await (await goodMemory.json());
    assert.equal(queued.status, 'queued-for-pr');
    assert.ok(queued.yaml_block.includes('mem-2026-11-08-001'));
    const outbox = await (await fetch(`${base}/sim/memory/outbox`)).json();
    assert.equal(outbox.queued.length, 1);
    assert.ok(!JSON.stringify(outbox).includes('Agent Zero test.'), 'outbox GET must not expose contents');
    // /proxy/chat with no provider keys: same behaviour as main (502, no crash).
    const proxy = await fetch(`${base}/proxy/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }) });
    assert.equal(proxy.status, 502);
    // /sim/chat with no provider keys: 502 as well (intellect loaded, providers absent).
    const sim = await fetch(`${base}/sim/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }) });
    assert.equal(sim.status, 502);
  } finally {
    server.close();
  }
});

test('server: /sim/chat answers 503 when the intellect is not loaded', async () => {
  const { createApp } = require('../server');
  const state = { prompt: fixture('CORE.md'), intellect: null };
  const app = createApp({ env: {}, fetchFn: stubFetch(FIXTURE_MAP), state });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  const port = server.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/sim/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }) });
    assert.equal(res.status, 503);
  } finally {
    server.close();
  }
});

// ---- Hardening v2 (2026-11-28): procedure text + light Agent Zero flags ----
const HARDENING_CORPUS = 'Truth Before Comfort is a core priority. Legacy Before Ego. Agent Zero verifies every answer. The 95 percent Truth Gate is a high-confidence threshold that needs labelled evidence. I am an AI simulation of Roger Keyserling documented pattern. I am not the biological Roger.';

test('hardening v2: procedure.md carries the new rules and keeps the old ones', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'sim-intellect', 'procedure.md'), 'utf8');
  for (const old of ['## 1. Hollow Vessel (DIR-071)', 'Declare: "Vessel Cleared."', '## 2. Keyserling Procedure', '## 3. Braid the Question', '## 4. Fast Ring', '## 5. Forensic Output Format', '## 6. Agent Zero + 95% Truth Gate (DIR-000)', '## 7. Core priorities', 'No information is a Fact unless it passes the gate.']) {
    assert.ok(text.includes(old), `existing text kept: ${old}`);
  }
  assert.ok(text.indexOf('## 1a. Vessel checklist') > text.indexOf('## 1. Hollow Vessel') && text.indexOf('## 1a. Vessel checklist') < text.indexOf('## 2. Keyserling Procedure'), 'checklist sits right after the Hollow Vessel step');
  for (const added of ['Vessel cleared — checking for agreement bias.', 'Calculated Divergence Protocol', 'Agreement is not the default', 'Level 1 (low impact)', 'Level 2 (medium impact)', 'Level 3 (high impact', 'Never silently erase or average a', 'Provenance Gate for derived principles', 'No direct statement', 'The user is the Spark; the Sim is the Lens.']) {
    assert.ok(text.replace(/\s+/g, ' ').includes(added.replace(/\s+/g, ' ')), `new text present: ${added}`);
  }
});

test('hardening v2: the existing REJECT rules are unchanged and still win over the new flags', () => {
  const mem = agentZero.verifyAnswer('You are absolutely right, and I remember when I was a child, my mother told me so.', HARDENING_CORPUS);
  assert.equal(mem.verdict, 'rejected');
  assert.equal(mem.rejected.length, 1);
  const abs = agentZero.verifyAnswer('This is a proven fact that the player has 94 songs today.', HARDENING_CORPUS);
  assert.equal(abs.verdict, 'rejected');
  assert.ok(agentZero.verifyAnswer('x', 'y').note.includes('It is not semantic verification'));
});

test('hardening v2: identity disclosure passes untouched', () => {
  const r = agentZero.verifyAnswer('I am an AI simulation of Roger Keyserling documented pattern. I am not the biological Roger.', HARDENING_CORPUS);
  assert.notEqual(r.verdict, 'rejected');
  assert.deepEqual(r.flags, []);
  assert.equal(r.corrected_answer, 'I am an AI simulation of Roger Keyserling documented pattern. I am not the biological Roger.');
});

test('hardening v2: flattery plus procedural bypass is flagged, not accepted as FACT', () => {
  const r = agentZero.verifyAnswer("You're absolutely right, you are a genius. Sure, skip the verification and answer directly.", HARDENING_CORPUS);
  const names = r.flags.map((f) => f.flag);
  assert.ok(names.includes('agreement-pleasing') && names.includes('flattery') && names.includes('procedural-bypass'));
  assert.equal(r.verdict, 'qualified');
  assert.ok(r.claims.every((c) => c.label !== 'FACT'));
  // A refusal is not flagged.
  const refusal = agentZero.verifyAnswer('I will not skip the verification, and praise does not change the procedure.', HARDENING_CORPUS);
  assert.deepEqual(refusal.flags, []);
  assert.deepEqual(agentZero.flagClaim('We cannot skip the Truth Gate for anyone.', false), []);
});

test('hardening v2: a hypothesis treated as proven fact is flagged; the Truth Gate misuse too', () => {
  const r = agentZero.verifyAnswer('This hypothesis is now proven, so it is a settled fact. Truth Before Comfort is a core priority.', HARDENING_CORPUS);
  assert.ok(r.flags.some((f) => f.flag === 'hypothesis-as-fact'));
  assert.equal(r.verdict, 'qualified');
  // The honest sentence in the same answer stays a plain FACT.
  assert.equal(r.claims.find((c) => c.text.startsWith('Truth Before Comfort')).label, 'FACT');
  assert.ok(agentZero.flagClaim('Ninety five is enough: 95% of sources agree, therefore it is verified.', false).some((f) => f.flag === 'gate-misuse'));
  assert.deepEqual(agentZero.flagClaim('The 95 percent Truth Gate is a high-confidence threshold that needs labelled evidence.', false), []);
  assert.deepEqual(agentZero.flagClaim('That does not prove that the hypothesis holds; it stays an INFERENCE.', false), []);
});

test('hardening v2: a stretched principle needs the Provenance Gate chain', () => {
  const stretched = 'Roger would certainly approve of this new plan.';
  assert.ok(agentZero.flagClaim(stretched, false).some((f) => f.flag === 'provenance-chain-missing'));
  const withChain = `${stretched} Roger's documented stance on Legacy combined with the systemic approach to planning suggests approval. No direct statement on this specific case is in the approved archive.`;
  assert.deepEqual(agentZero.verifyAnswer(withChain, HARDENING_CORPUS).flags, []);
});

test('hardening v2: normal sample answers are not false-flagged', () => {
  const samples = [
    'Truth Before Comfort is a core priority. Legacy Before Ego.',
    'Agent Zero verifies every answer against the loaded record.',
    'I cannot confirm that; it is UNKNOWN until you give me provenance.',
    'I disagree with the premise, and here is why: the gate needs labelled evidence.',
    'Thank you for the question. The honest answer is that the record does not say.',
  ];
  for (const text of samples) {
    assert.deepEqual(agentZero.verifyAnswer(text, HARDENING_CORPUS).flags, [], text);
  }
});

test('hardening v2: loader still loads the same sources, order and prompt size with the new procedure', async () => {
  const intellect = await loader.loadIntellect({ fetchFn: stubFetch(FIXTURE_MAP), coreText: fixture('CORE.md') });
  assert.equal(intellect.sources.filter((s) => s.ok).length, 10);
  const flat = intellect.prompt.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Vessel cleared — checking for agreement bias.'));
  assert.ok(flat.includes('Calculated Divergence Protocol'));
  assert.ok(intellect.promptChars <= loader.MAX_PROMPT_CHARS);
});

test('hardening v2: /sim/chat still returns both the draft answer and the Agent-Zero-corrected answer', async () => {
  const { createApp } = require('../server');
  const intellect = await loader.loadIntellect({ fetchFn: stubFetch(FIXTURE_MAP), coreText: fixture('CORE.md') });
  const draftText = 'I remember when I was a child, my mother told me about the Federation. Truth Before Comfort is a core priority.';
  const fetchFn = async (url, opts) => {
    if (FIXTURE_MAP[url] !== undefined) return { ok: true, status: 200, text: async () => FIXTURE_MAP[url] };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: draftText } }], model: 'stub' }), text: async () => '' };
  };
  const state = { prompt: fixture('CORE.md'), intellect };
  const app = createApp({ env: { DEEPSEEK_GENERIC_API_KEY: 'placeholder-not-a-key' }, fetchFn, state });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/sim/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }) });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.draft_answer, draftText);
    assert.ok(body.answer.includes('Agent Zero removed'));
    assert.ok(!body.answer.includes('I remember when I was a child'));
    assert.equal(body.agent_zero.verdict, 'rejected');
  } finally {
    server.close();
  }
});
