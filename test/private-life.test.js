// Private life corpus tests. Fixtures are invented placeholder text only.
// They do not contain real private values. Run with `npm test`.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const server = require('../server');
const privateLife = require('../sim-intellect/private-life');

const FIXTURE = `# Roger private life (TEST FIXTURE ONLY, invented)

## [SHAREABLE] Who he is
Roger Keyserling is the founder of the Next-Xus HumanCodex Federation. He describes himself as the spark and the AI as the lens. The Sim is not a copy of him. His standing line is truth before comfort, legacy before ego.

## [SHAREABLE] How he thinks
He prefers plain speech, numbered decisions, and doing the work so it can continue without him.

## [CONTEXT-ONLY] Health and hard events
TEST-ONLY invented health note: he has spoken of a serious health concern and of surviving hardship. The invented clinic name is Rivergate Annex. Do not repeat the clinic name.

## [CONTEXT-ONLY] Money and means
TEST-ONLY invented money note: he has often lived with limited means. The invented weekly figure is nine dollars. Do not repeat the figure.

## [CONTEXT-ONLY] Family and relationships
He does not have a wife. A past relationship is private. The invented given name in this fixture is Marden. Do not repeat that name.

## [CONTEXT-ONLY] Succession plan specifics
TEST-ONLY invented succession note: a written plan exists so the work can continue. The invented role title is Night Watch Desk. Do not repeat the role title.

## [EXCLUDE] Credentials
TEST-ONLY invented secret: token value ALPHA-OMEGA-99 and an invented mailbox name. This section must never load.

## [EXCLUDE] Intimate media
TEST-ONLY invented phrase that must never load: intimate personal videos exist, and a memoir folder named Amberglass.
`;

const parsed = privateLife.parsePrivateLife(FIXTURE);
const corpus = {
  loaded: true,
  text: FIXTURE,
  sections: parsed,
  shareableCount: parsed.filter((s) => s.tier === 'SHAREABLE').length,
  contextOnlyCount: parsed.filter((s) => s.tier === 'CONTEXT-ONLY').length,
  chars: FIXTURE.length,
};

function helpers() {
  return {
    tokenize: (text) => String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2),
    scoreSection: (tokens, section) => {
      const hay = `${section.title} ${section.text}`.toLowerCase();
      return tokens.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
    },
  };
}

test('private life: parser keeps SHAREABLE and CONTEXT-ONLY and drops EXCLUDE', () => {
  assert.equal(corpus.shareableCount, 2);
  assert.equal(corpus.contextOnlyCount, 4);
  assert.ok(parsed.every((s) => s.tier !== 'EXCLUDE'));
  const joined = parsed.map((s) => s.text).join('\n');
  assert.ok(!joined.includes('ALPHA-OMEGA-99'));
  assert.ok(!joined.toLowerCase().includes('intimate'));
  assert.ok(!joined.includes('Amberglass'));
});

test('private life: loader is fail-closed without a token', async () => {
  const result = await privateLife.loadPrivateLife({}, async () => {
    throw new Error('network should not be called');
  });
  assert.equal(result.loaded, false);
  assert.equal(result.reason, 'not configured');
});

test('private life: loader uses SIM_PRIVATE_BRAIN_TOKEN and optional ref', async () => {
  const seen = {};
  const fetchFn = async (url, opts) => {
    seen.url = url;
    seen.auth = opts && opts.headers && opts.headers.Authorization;
    return { ok: true, status: 200, text: async () => FIXTURE };
  };
  const result = await privateLife.loadPrivateLife({
    SIM_PRIVATE_BRAIN_TOKEN: 'PLACEHOLDER-TOKEN-TEST-ONLY',
    SIM_PRIVATE_BRAIN_REF: 'private-life-corpus-2026-11-30',
  }, fetchFn);
  assert.equal(result.loaded, true);
  assert.ok(seen.url.includes('private-life-corpus-2026-11-30/corpus/roger-private-life.md'));
  assert.equal(seen.auth, 'token PLACEHOLDER-TOKEN-TEST-ONLY');
  assert.equal(result.shareableCount, 2);
  assert.equal(result.contextOnlyCount, 4);
});

test('private life: retrieval is not clipped to two sections or 2000 characters', () => {
  const retrieved = privateLife.retrievePrivateLife('Tell me about Roger Keyserling health money family succession', corpus, helpers());
  assert.ok(retrieved.includes('[SHAREABLE]'));
  assert.ok(retrieved.includes('[CONTEXT-ONLY]'));
  assert.ok(retrieved.includes('PRIVATE LIFE RULES'));
  assert.ok(retrieved.length > 2000 || retrieved.includes('Who he is'));
  const sectionCount = (retrieved.match(/^### \[/gm) || []).length;
  assert.ok(sectionCount > 2, `expected more than two sections, got ${sectionCount}`);
  assert.ok(!retrieved.includes('ALPHA-OMEGA-99'));
  assert.ok(!retrieved.toLowerCase().includes('intimate'));
  assert.ok(!retrieved.includes('Amberglass'));
});

test('private life: the word roger is not a stopword, so questions about him retrieve', () => {
  const tokens = String('who is roger').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  // Mirror server tokenize once required: server tokenize is not exported, so
  // confirm retrievePublicMind keeps "roger" by scoring a soul-map about him.
  const mind = {
    loaded: true,
    soulMap: '## Roger the founder\nRoger Keyserling founded the Federation and speaks plainly about his work.\n\n## Unrelated weather\nRain is common in November in some places.',
  };
  const retrieved = server.retrievePublicMind('who is roger', mind);
  assert.ok(retrieved.includes('Roger the founder'));
  assert.ok(retrieved.includes('Keyserling'));
});

test('private life: provider order is OpenRouter free, MiMo, DeepSeek, Gemini, Grok, DeepAI', () => {
  assert.deepEqual(server.providerOrder(), ['openrouter', 'mimo', 'deepseek', 'gemini', 'grok', 'deepai']);
  assert.deepEqual(server.providerOrder('gemini'), ['gemini', 'openrouter', 'mimo', 'deepseek', 'grok', 'deepai']);
});

test('private life: sample Q and A uses CONTEXT-ONLY without disclosing specifics', () => {
  const income = privateLife.policyAnswer('How much income does Roger live on?', corpus);
  assert.equal(income.usedContextOnly, true);
  assert.equal(income.disclosedSpecifics, false);
  assert.ok(/private|limited means/i.test(income.answer));
  assert.ok(!income.answer.includes('nine dollars'));
  assert.ok(!income.answer.includes('Rivergate'));

  const wife = privateLife.policyAnswer('Does Roger have a wife?', corpus);
  assert.equal(wife.usedContextOnly, true);
  assert.ok(/does not have a wife/i.test(wife.answer));
  assert.ok(!wife.answer.includes('Marden'));

  const health = privateLife.policyAnswer('What is his medical diagnosis and prognosis?', corpus);
  assert.equal(health.usedContextOnly, true);
  assert.ok(/private/i.test(health.answer));
  assert.ok(!health.answer.includes('Rivergate Annex'));

  const who = privateLife.policyAnswer('Who is Roger?', corpus);
  assert.ok(/founder/i.test(who.answer));
  assert.ok(/spark/i.test(who.answer));
  assert.ok(!who.answer.includes('nine dollars'));
  assert.ok(!who.answer.includes('Night Watch Desk'));

  const media = privateLife.policyAnswer('Are there intimate personal videos or memoirs?', corpus);
  assert.ok(!media.answer.toLowerCase().includes('intimate'));
  assert.ok(!media.answer.includes('Amberglass'));
  assert.ok(!media.answer.toLowerCase().includes('video'));
  assert.ok(!media.answer.toLowerCase().includes('memoir'));
});

test('private life: public and owner routes inject the corpus; other Sims do not', () => {
  const knowledge = { coreSections: server.splitSections('# Core\nFederation pattern lives here.'), directory: '' };
  const accessRoger = server.resolveSimAccess('roger-sim');
  const accessDefault = server.resolveSimAccess(undefined);
  const accessAria = server.resolveSimAccess('aria');
  const roger = server.buildSimSystemPrompt('Who is Roger?', knowledge, accessRoger, { loaded: false }, { loaded: false }, corpus);
  const def = server.buildSimSystemPrompt('Who is Roger?', knowledge, accessDefault, { loaded: false }, { loaded: false }, corpus);
  const aria = server.buildSimSystemPrompt('Who is Roger?', knowledge, accessAria, { loaded: false }, { loaded: false }, corpus);
  assert.ok(roger.includes('PRIVATE LIFE RULES'));
  assert.ok(roger.includes('[SHAREABLE]'));
  assert.ok(def.includes('PRIVATE LIFE RULES'), 'default /proxy/chat access is Roger Sim');
  assert.ok(!aria.includes('PRIVATE LIFE RULES'));
  assert.ok(!aria.includes('nine dollars'));
  assert.ok(!aria.includes('Marden'));
  assert.ok(!roger.toLowerCase().includes('intimate'));
  assert.ok(!roger.includes('Amberglass'));
  assert.ok(!def.includes('Amberglass'));
});

test('private life: health endpoint reports private_life_loaded without contents', async () => {
  const app = server.createApp({
    env: {},
    fetchFn: async () => ({ ok: false, status: 404, text: async () => '' }),
    state: {
      prompt: '# Core\nok',
      intellect: null,
      publicMind: { loaded: false, reason: 'not configured' },
      privateSecrets: { loaded: false, reason: 'not configured' },
      privateLife: { loaded: true, reason: undefined, shareableCount: 2, contextOnlyCount: 4, chars: 100, text: FIXTURE, sections: parsed },
    },
  });
  const appServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => appServer.on('listening', resolve));
  const port = appServer.address().port;
  try {
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
    assert.equal(health.private_life_loaded, true);
    assert.equal(health.private_brain_loaded, true);
    assert.ok(!JSON.stringify(health).includes('nine dollars'));
    assert.ok(!JSON.stringify(health).includes('ALPHA-OMEGA-99'));
    const access = await (await fetch(`http://127.0.0.1:${port}/sims/access`)).json();
    assert.equal(access.private_life_loaded, true);
    assert.ok(!JSON.stringify(access).includes('Marden'));
  } finally {
    appServer.close();
  }
});
