'use strict';
// Run: node --test web-static/rate-limit.test.js
// Unit tests for the daily limiter, plus end-to-end tests that start the real
// servers against a fake model (ANTHROPIC_API_URL) so no money is spent.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { createLimiter, clientIp } = require('./rate-limit');

const DAY = 24 * 60 * 60 * 1000;

test('allows up to the per-person limit, then refuses that person only', () => {
  let t = 0;
  const lim = createLimiter({ perIp: 2, global: 100, now: () => t });
  assert.ok(lim.take('a').ok);
  assert.ok(lim.take('a').ok);
  const third = lim.take('a');
  assert.strictEqual(third.ok, false);
  assert.strictEqual(third.reason, 'person');
  assert.ok(lim.take('b').ok, 'another person is not affected');
});

test('a person gets their tries back after 24 hours', () => {
  let t = 0;
  const lim = createLimiter({ perIp: 1, global: 100, now: () => t });
  assert.ok(lim.take('a').ok);
  t = DAY - 1;
  assert.strictEqual(lim.take('a').ok, false);
  t = DAY;
  assert.ok(lim.take('a').ok);
});

test('the daily total caps everyone together', () => {
  let t = 0;
  const lim = createLimiter({ perIp: 10, global: 3, now: () => t });
  assert.ok(lim.take('a').ok);
  assert.ok(lim.take('b').ok);
  assert.ok(lim.take('c').ok);
  const r = lim.take('d');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'everyone');
});

test('a refunded try does not count (used when Claude was never called)', () => {
  let t = 0;
  const lim = createLimiter({ perIp: 1, global: 1, now: () => t });
  const r = lim.take('a');
  lim.refund(r);
  lim.refund(r); // refunding twice is harmless
  assert.ok(lim.take('a').ok);
});

test('refused message says when to come back', () => {
  let t = 0;
  const lim = createLimiter({ perIp: 1, global: 100, now: () => t });
  lim.take('a');
  t = 60 * 60 * 1000; // 1h later
  const r = lim.take('a');
  assert.match(r.message, /23 hours/);
});

test('clientIp uses the address nginx sets, else the socket', () => {
  assert.strictEqual(clientIp({ headers: { 'x-real-ip': ' 1.2.3.4 ' }, socket: { remoteAddress: '127.0.0.1' } }), '1.2.3.4');
  assert.strictEqual(clientIp({ headers: {}, socket: { remoteAddress: '9.9.9.9' } }), '9.9.9.9');
});

// ---------- end to end against a fake model ----------

function fakeModel(reply) {
  return new Promise((resolve) => {
    let calls = 0;
    const srv = http.createServer((req, res) => {
      calls++;
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ content: [{ type: 'text', text: reply }], stop_reason: 'end_turn' }));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/v1/messages`, calls: () => calls }));
  });
}

function startServer(file, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, file)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => { if (/server on/.test(String(d))) resolve(p); });
    p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', (c) => reject(new Error(file + ' exited ' + c)));
  });
}

function post(port, body, ip, ctype) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(body);
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers: { 'content-type': ctype, 'content-length': data.length, 'x-real-ip': ip } }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    });
    req.on('error', reject); req.end(data);
  });
}

test('critique server: 2 reviews per person, then a friendly 429, model not called', async () => {
  const fake = await fakeModel('{"verdict":"ok"}');
  const port = 3290;
  const srv = await startServer('critique-server.js', {
    PORT: String(port), ANTHROPIC_API_KEY: 'test-not-a-real-key', ANTHROPIC_API_URL: fake.url,
    EDITOR_DIR: path.join(__dirname, '..', 'editor'), CRITIQUE_PER_PERSON_DAILY: '2', CRITIQUE_DAILY_TOTAL: '50',
  });
  try {
    const deck = JSON.stringify({ text: 'Slide 1 test deck' });
    assert.strictEqual((await post(port, deck, '5.5.5.5', 'application/json')).status, 200);
    assert.strictEqual((await post(port, deck, '5.5.5.5', 'application/json')).status, 200);
    const third = await post(port, deck, '5.5.5.5', 'application/json');
    assert.strictEqual(third.status, 429);
    assert.match(third.body.error, /reviews/i);
    assert.strictEqual(fake.calls(), 2, 'the refused request never reached the model');
    assert.strictEqual((await post(port, deck, '6.6.6.6', 'application/json')).status, 200, 'other people still get theirs');
    assert.strictEqual((await post(port, JSON.stringify({ text: '' }), '7.7.7.7', 'application/json')).status, 400, 'empty deck is refused before counting');
  } finally { srv.kill(); fake.srv.close(); }
});

test('coach server: per-person limit applies, a request refused before Claude does not use up a try', async () => {
  const fake = await fakeModel('hello');
  const port = 3291;
  const srv = await startServer('coach-server.js', {
    COACH_PORT: String(port), ANTHROPIC_API_KEY: 'test-not-a-real-key', ANTHROPIC_API_URL: fake.url,
    EDITOR_DIR: path.join(__dirname, '..', 'editor'), COACH_PER_PERSON_DAILY: '1', COACH_DAILY_TOTAL: '50',
  });
  try {
    const empty = await post(port, JSON.stringify({ action: 'chat', messages: [] }), '8.8.8.8', 'application/json');
    assert.strictEqual(empty.status, 400, 'empty chat fails');
    const ok = await post(port, JSON.stringify({ action: 'chat', messages: [{ role: 'user', content: 'hi' }] }), '8.8.8.8', 'application/json');
    assert.strictEqual(ok.status, 200, 'the failed one did not use up the try');
    const no = await post(port, JSON.stringify({ action: 'chat', messages: [{ role: 'user', content: 'again' }] }), '8.8.8.8', 'application/json');
    assert.strictEqual(no.status, 429);
    assert.strictEqual(fake.calls(), 1);
  } finally { srv.kill(); fake.srv.close(); }
});

test('critique server: once the model was called, a bad answer still counts (hard ceiling)', async () => {
  const fake = await fakeModel('not json at all');
  const port = 3292;
  const srv = await startServer('critique-server.js', {
    PORT: String(port), ANTHROPIC_API_KEY: 'test-not-a-real-key', ANTHROPIC_API_URL: fake.url,
    EDITOR_DIR: path.join(__dirname, '..', 'editor'), CRITIQUE_PER_PERSON_DAILY: '5', CRITIQUE_DAILY_TOTAL: '2',
  });
  try {
    const deck = JSON.stringify({ text: 'Slide 1 test deck' });
    assert.strictEqual((await post(port, deck, '1.1.1.1', 'application/json')).status, 502);
    assert.strictEqual((await post(port, deck, '2.2.2.2', 'application/json')).status, 502);
    const third = await post(port, deck, '3.3.3.3', 'application/json');
    assert.strictEqual(third.status, 429, 'daily total reached by paid failures');
    assert.strictEqual(fake.calls(), 2);
  } finally { srv.kill(); fake.srv.close(); }
});

test('critique server: not configured (no key) does not use up a try', async () => {
  const port = 3293;
  const env = { ...process.env }; delete env.ANTHROPIC_API_KEY;
  const srv = await startServer('critique-server.js', {
    ...env, ANTHROPIC_API_KEY: '', PORT: String(port),
    EDITOR_DIR: path.join(__dirname, '..', 'editor'), CRITIQUE_PER_PERSON_DAILY: '1', CRITIQUE_DAILY_TOTAL: '1',
  });
  try {
    const deck = JSON.stringify({ text: 'Slide 1 test deck' });
    assert.strictEqual((await post(port, deck, '4.4.4.4', 'application/json')).status, 503);
    assert.strictEqual((await post(port, deck, '4.4.4.4', 'application/json')).status, 503, 'still 503, not 429');
  } finally { srv.kill(); }
});

test('a limit of 0 pauses the tool with a plain message', () => {
  const lim = createLimiter({ perIp: 0, global: 0, now: () => 0 });
  const r = lim.take('a');
  assert.strictEqual(r.ok, false);
  assert.doesNotMatch(r.message, /NaN/);
});
