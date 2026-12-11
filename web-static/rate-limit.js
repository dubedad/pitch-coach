'use strict';
/**
 * rate-limit.js — daily limits so a public link can't run up the Anthropic bill.
 *
 * Two caps, both over a rolling 24 hours:
 *   perIp   — tries per person (by IP address)
 *   global  — tries for everyone together (the hard ceiling on daily spend)
 * In memory only: a server restart resets the counts. Dependency-free.
 * The servers refund a try only when Claude was never called (e.g. key missing),
 * so every model call counts against the limits.
 */
const WINDOW_MS = 24 * 60 * 60 * 1000;

function hoursText(ms) {
  const h = Math.max(1, Math.ceil(ms / (60 * 60 * 1000)));
  return h === 1 ? 'about an hour' : `about ${h} hours`;
}

function createLimiter({ perIp, global, noun = 'tries', windowMs = WINDOW_MS, now = Date.now }) {
  const people = new Map(); // ip -> [timestamps]
  let all = [];             // timestamps, everyone
  const prune = (arr, t) => { while (arr.length && arr[0] <= t - windowMs) arr.shift(); };

  function sweep(t) {
    if (people.size < 5000) return;
    for (const [ip, arr] of people) { prune(arr, t); if (!arr.length) people.delete(ip); }
  }

  function take(ip) {
    const t = now();
    prune(all, t);
    const mine = people.get(ip) || [];
    prune(mine, t);
    if (mine.length >= perIp) {
      if (!mine.length) return { ok: false, reason: 'person', message: 'This free tool is paused right now. Please try again later.' };
      const wait = mine[0] + windowMs - t;
      return { ok: false, reason: 'person', message: `You've used today's ${perIp} free ${noun}. Try again in ${hoursText(wait)}.` };
    }
    if (all.length >= global) {
      if (!all.length) return { ok: false, reason: 'everyone', message: 'This free tool is paused right now. Please try again later.' };
      const wait = all[0] + windowMs - t;
      return { ok: false, reason: 'everyone', message: `This free tool has hit its daily limit. Try again in ${hoursText(wait)}.` };
    }
    mine.push(t); people.set(ip, mine); all.push(t);
    sweep(t);
    return { ok: true, ip, t };
  }

  function refund(r) {
    if (!r || !r.ok || r.refunded) return;
    r.refunded = true;
    const mine = people.get(r.ip);
    if (mine) { const i = mine.lastIndexOf(r.t); if (i >= 0) mine.splice(i, 1); }
    const j = all.lastIndexOf(r.t); if (j >= 0) all.splice(j, 1);
  }

  return { take, refund };
}

// nginx sets X-Real-IP from the real visitor address (and overwrites any value the visitor sends).
function clientIp(req) {
  const h = req.headers && req.headers['x-real-ip'];
  return String(h || (req.socket && req.socket.remoteAddress) || 'unknown').trim();
}

function envInt(name, fallback) {
  const n = parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

module.exports = { createLimiter, clientIp, envInt };
