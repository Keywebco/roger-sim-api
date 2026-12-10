// OpenRouter free-first chain tests (Roger via Pontus, Dec 10, 2026). No real keys, no network.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createApp, PROVIDERS, providerOrder } = require('../server');

const KEYS = { OPENROUTER_API_KEY: 'placeholder-or', MIMO_API_KEY: 'placeholder-mimo', DEEPSEEK_API_KEY: 'placeholder-ds', GEMINI_API_KEY: 'placeholder-gem' };
const HOSTS = { 'openrouter.ai': 'openrouter', 'api.xiaomimimo.com': 'mimo', 'api.deepseek.com': 'deepseek', 'generativelanguage.googleapis.com': 'gemini' };
const okJson = (o) => { const p = JSON.stringify(o); return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => JSON.parse(p), body: Readable.from([p]) }; };
const fail = (status) => ({ ok: false, status, headers: new Map(), json: async () => ({}), body: Readable.from(['']) });
function fetcher(behavior, calls) {
  return async (url, options = {}) => {
    const name = HOSTS[new URL(url).hostname];
    if (!name) throw new Error(`unexpected host ${url}`);
    calls.push({ name, url, options });
    const b = behavior[name] || 'ok';
    if (typeof b === 'number') return fail(b);
    return okJson({ choices: [{ message: { role: 'assistant', content: b === 'empty' ? '' : `answer from ${name}` }, finish_reason: 'stop' }] });
  };
}
async function start(behavior) {
  const calls = [];
  const app = createApp({ env: KEYS, fetchFn: fetcher(behavior, calls), state: { prompt: 'ROGER-SIM-PROMPT', intellect: { loaded: true, prompt: 'P', corpus: '', loadedAt: 'x', query: () => ({ matches: [] }) } } });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.on('listening', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}`, calls };
}
const post = (base, body) => fetch(`${base}/proxy/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify(body) });
const MSG = [{ role: 'user', content: 'hello' }];

test('free-first: an easy question is answered by OpenRouter free and nothing paid is called', async () => {
  const { srv, base, calls } = await start({});
  try {
    const r = await post(base, { messages: MSG });
    assert.equal(r.status, 200);
    assert.match(JSON.stringify(await r.json()), /answer from openrouter/);
    assert.deepEqual(calls.map((c) => c.name), ['openrouter']);
    const sent = JSON.parse(calls[0].options.body);
    assert.equal(sent.model, 'openrouter/free');
    assert.deepEqual(sent.reasoning, { enabled: false });
    assert.equal(calls[0].options.headers['HTTP-Referer'], 'https://next-xus.net');
  } finally { srv.close(); }
});

test('free-first: a hard task goes to MiMo first and leaves OpenRouter for last (order only; public routes ignore difficulty)', async () => {
  assert.deepEqual(providerOrder('auto', 'hard').slice(0, 2), ['mimo', 'deepseek']);
  assert.equal(providerOrder('auto', 'hard').at(-1), 'openrouter');
  const { srv, base, calls } = await start({});
  try {
    await post(base, { messages: MSG, difficulty: 'hard' });   // a browser cannot ask for the paid-first order
    assert.deepEqual(calls.map((c) => c.name), ['openrouter']);
  } finally { srv.close(); }
});

test('free-first: OpenRouter 429 (daily free cap), 402, 5xx or empty reply falls on to MiMo, then DeepSeek, then Gemini', async () => {
  for (const b of [429, 402, 403, 503, 'empty']) {
    const { srv, base, calls } = await start({ openrouter: b });
    try {
      const r = await post(base, { messages: MSG, stream: false });
      assert.equal(r.status, 200, `status for openrouter=${b}`);
      assert.equal(calls[0].name, 'openrouter');
      assert.equal(calls[1].name, 'mimo');
    } finally { srv.close(); }
  }
  const { srv, base, calls } = await start({ openrouter: 429, mimo: 500, deepseek: 402 });
  try {
    const r = await post(base, { messages: MSG });
    assert.equal(r.status, 200);
    assert.deepEqual(calls.map((c) => c.name), ['openrouter', 'mimo', 'deepseek', 'gemini']);
  } finally { srv.close(); }
});

test('free-first: DeepSeek keeps its key names, model and place; an explicit deepseek model still goes first', () => {
  assert.equal(PROVIDERS.deepseek.env, 'DEEPSEEK_API_KEY');
  assert.equal(PROVIDERS.deepseek.envFallback, 'DEEPSEEK_GENERIC_API_KEY');
  assert.equal(PROVIDERS.deepseek.model, 'deepseek-chat');
  assert.deepEqual(providerOrder('deepseek').slice(0, 2), ['deepseek', 'openrouter']);
  assert.ok(providerOrder().indexOf('mimo') < providerOrder().indexOf('deepseek'));
});
