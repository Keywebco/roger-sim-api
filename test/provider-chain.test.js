// Five-provider chain tests (Chief of Staff reconcile of PR #18 onto main, 2026-12-02).
// Order MiMo, DeepSeek, Gemini, Grok, DeepAI; unset keys skipped; failover on
// HTTP errors, empty replies and timeouts; DeepAI url-encoded form + api-key
// header on /proxy/chat, /sim/chat and /proxy/sim; DeepSeek key name fallback.
// No real keys and no network: fetch is a stub and every key is a placeholder.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const server = require('../server');
const { createApp, PROVIDERS, providerOrder, providerKey } = server;

const ALL_KEYS = {
  MIMO_API_KEY: 'placeholder-mimo', DEEPSEEK_API_KEY: 'placeholder-deepseek', GEMINI_API_KEY: 'placeholder-gemini',
  XAI_API_KEY: 'placeholder-xai', DEEPAI_API_KEY: 'placeholder-deepai',
};
const HOSTS = { 'api.xiaomimimo.com': 'mimo', 'api.deepseek.com': 'deepseek', 'generativelanguage.googleapis.com': 'gemini', 'api.x.ai': 'grok', 'api.deepai.org': 'deepai' };

function okJson(obj) {
  const payload = JSON.stringify(obj);
  return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => JSON.parse(payload), body: Readable.from([payload]) };
}
function fail(status) {
  return { ok: false, status, headers: new Map(), json: async () => ({}), body: Readable.from(['']) };
}
// behavior: { mimo: 401 | 'empty' | 'timeout' | 'ok', ... } (default 'ok')
function chainFetch(behavior, calls) {
  return async (url, options = {}) => {
    const name = HOSTS[new URL(url).hostname];
    if (!name) throw new Error(`unexpected host ${url}`);
    calls.push({ name, url, options });
    const b = behavior[name] || 'ok';
    if (b === 'timeout') {
      return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }
    if (typeof b === 'number') return fail(b);
    if (name === 'deepai') return okJson({ output: b === 'empty' ? '' : `answer from ${name}` });
    return okJson({ choices: [{ message: { role: 'assistant', content: b === 'empty' ? '' : `answer from ${name}` }, finish_reason: 'stop' }] });
  };
}
function fakeIntellect() {
  return { loaded: true, prompt: 'INTELLECT-PROMPT', corpus: '', loadedAt: '2026-12-02T00:00:00Z', query: () => ({ matches: [] }) };
}
async function start(env, behavior) {
  const calls = [];
  const app = createApp({ env, fetchFn: chainFetch(behavior, calls), state: { prompt: 'ROGER-SIM-PROMPT', intellect: fakeIntellect() } });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.on('listening', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}`, calls };
}
function post(base, path, body) {
  return fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://next-xus.net' }, body: JSON.stringify(body) });
}
const MSG = [{ role: 'user', content: 'hello' }];
const PERSONA = 'You are Nurse Sim, a simulation of the role of a Registered Nurse.';

test('chain: table order, models, and free-first default (OpenRouter free, then MiMo)', () => {
  assert.deepEqual(Object.keys(PROVIDERS), ['mimo', 'deepseek', 'gemini', 'grok', 'deepai', 'openrouter']);
  assert.deepEqual(providerOrder(), ['openrouter', 'mimo', 'deepseek', 'gemini', 'grok', 'deepai']);
  assert.deepEqual(providerOrder('mimo'), ['openrouter', 'mimo', 'deepseek', 'gemini', 'grok', 'deepai']);
  assert.deepEqual(providerOrder('auto', 'hard'), ['mimo', 'deepseek', 'gemini', 'grok', 'deepai', 'openrouter']);
  assert.equal(PROVIDERS.openrouter.model, 'openrouter/free');
  assert.equal(PROVIDERS.grok.model, 'grok-4.7');
  assert.equal(PROVIDERS.grok.env, 'XAI_API_KEY');
  assert.equal(PROVIDERS.deepai.type, 'deepai');
  assert.equal(providerOrder('grok-3-mini')[0], 'grok', 'old alias still routes to the grok leg');
});

test('chain: DEEPSEEK_API_KEY is read first, DEEPSEEK_GENERIC_API_KEY is the fallback', () => {
  assert.equal(providerKey(PROVIDERS.deepseek, { DEEPSEEK_API_KEY: 'a', DEEPSEEK_GENERIC_API_KEY: 'b' }), 'a');
  assert.equal(providerKey(PROVIDERS.deepseek, { DEEPSEEK_GENERIC_API_KEY: 'b' }), 'b');
  assert.equal(providerKey(PROVIDERS.deepseek, {}), '');
  assert.equal(providerKey(PROVIDERS.mimo, { DEEPSEEK_GENERIC_API_KEY: 'b' }), '');
});

test('chain: /proxy/chat with no model goes to MiMo first and stops there', async () => {
  const { srv, base, calls } = await start(ALL_KEYS, {});
  try {
    const res = await post(base, '/proxy/chat', { messages: MSG });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).choices[0].message.content, 'answer from mimo');
    assert.deepEqual(calls.map((c) => c.name), ['mimo']);
    assert.equal(JSON.parse(calls[0].options.body).model, 'mimo-v2.6-flash');
  } finally { srv.close(); }
});

test('chain: full failover MiMo 401, DeepSeek 500, Gemini 503, Grok 429, then DeepAI answers (non-stream /proxy/chat)', async () => {
  const { srv, base, calls } = await start(ALL_KEYS, { mimo: 401, deepseek: 500, gemini: 503, grok: 429 });
  try {
    const res = await post(base, '/proxy/chat', { messages: MSG });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.choices[0].message.content, 'answer from deepai');
    assert.deepEqual(calls.map((c) => c.name), ['mimo', 'deepseek', 'gemini', 'grok', 'deepai']);
    const grokBody = JSON.parse(calls[3].options.body);
    assert.equal(grokBody.model, 'grok-4.7');
    const d = calls[4].options;
    assert.equal(d.headers['api-key'], 'placeholder-deepai');
    assert.equal(d.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.ok(typeof d.body === 'string' && d.body.startsWith('text='), 'DeepAI body is a url-encoded string, not a FormData object');
    assert.ok(!JSON.stringify(j).includes('placeholder-'), 'no key in the reply');
  } finally { srv.close(); }
});

test('chain: /sim/chat skips empty replies and fails over all the way to DeepAI', async () => {
  const { srv, base, calls } = await start(ALL_KEYS, { mimo: 'empty', deepseek: 'empty', gemini: 'empty', grok: 'empty' });
  try {
    const res = await post(base, '/sim/chat', { messages: MSG });
    assert.equal(res.status, 200);
    assert.deepEqual(calls.map((c) => c.name), ['mimo', 'deepseek', 'gemini', 'grok', 'deepai']);
    assert.ok(calls[4].options.body.startsWith('text='));
  } finally { srv.close(); }
});

test('chain: unset keys are skipped (only Gemini and DeepAI set)', async () => {
  const { srv, base, calls } = await start({ GEMINI_API_KEY: 'placeholder-gemini', DEEPAI_API_KEY: 'placeholder-deepai' }, { gemini: 503 });
  try {
    const res = await post(base, '/proxy/chat', { messages: MSG });
    assert.equal(res.status, 200);
    assert.deepEqual(calls.map((c) => c.name), ['gemini', 'deepai']);
  } finally { srv.close(); }
});

test('chain: a hung leg times out and the next leg answers (completeChat via /sim/chat)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { srv, base, calls } = await start(ALL_KEYS, { mimo: 'timeout' });
  try {
    const pending = post(base, '/sim/chat', { messages: MSG });
    // Let the request reach the hung MiMo call, then fire the 90 s leg timeout.
    for (let i = 0; i < 50 && !calls.length; i += 1) await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(90000);
    const res = await pending;
    assert.equal(res.status, 200);
    assert.deepEqual(calls.map((c) => c.name), ['mimo', 'deepseek']);
  } finally { srv.close(); }
});

test('chain: a streamed request skips DeepAI (it cannot stream) and returns 502 when all others fail', async () => {
  const { srv, base, calls } = await start(ALL_KEYS, { mimo: 500, deepseek: 500, gemini: 500, grok: 500 });
  try {
    const res = await post(base, '/proxy/chat', { messages: MSG, stream: true });
    assert.equal(res.status, 502);
    assert.deepEqual(calls.map((c) => c.name), ['mimo', 'deepseek', 'gemini', 'grok']);
  } finally { srv.close(); }
});

test('chain: /proxy/sim relay is MiMo first and uses the DeepAI adapter as its last leg', async () => {
  const first = await start(ALL_KEYS, {});
  try {
    const res = await post(first.base, '/proxy/sim', { persona: PERSONA, messages: MSG });
    assert.equal(res.status, 200);
    assert.deepEqual(first.calls.map((c) => c.name), ['mimo']);
  } finally { first.srv.close(); }
  const last = await start(ALL_KEYS, { mimo: 500, deepseek: 500, gemini: 500, grok: 500 });
  try {
    const res = await post(last.base, '/proxy/sim', { persona: PERSONA, messages: MSG });
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.relay, 'proxy/sim');
    assert.equal(j.choices[0].message.content, 'answer from deepai');
    const d = last.calls[4].options;
    assert.equal(d.headers['Content-Type'], 'application/x-www-form-urlencoded');
  } finally { last.srv.close(); }
});

test('chain: no keys at all returns 502 with a plain message and no provider call', async () => {
  const { srv, base, calls } = await start({}, {});
  try {
    const res = await post(base, '/proxy/chat', { messages: MSG });
    assert.equal(res.status, 502);
    assert.equal(calls.length, 0);
  } finally { srv.close(); }
});
