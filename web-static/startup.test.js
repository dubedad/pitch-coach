'use strict';
// Run: node --test web-static/startup.test.js
// Starting a server from a plain repo checkout, with no settings, must find the
// editor rules (and, for the coach, the wiki). A server that starts without them
// still answers, but reviews without its rules, so this checks the paths it reports.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function startupLine(file, env) {
  return new Promise((resolve, reject) => {
    const clean = { ...process.env };
    for (const k of ['EDITOR_DIR', 'WIKI_DIR', 'ANTHROPIC_API_KEY']) delete clean[k];
    const p = spawn(process.execPath, [path.join(__dirname, file)], {
      env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('exit', (code) => { clearTimeout(timer); if (!out.includes('\n')) reject(new Error('server exited (' + code + '): ' + err)); });
    const timer = setTimeout(() => { p.kill(); reject(new Error('no start-up line: ' + out + err)); }, 5000);
    p.stdout.on('data', (d) => {
      out += d;
      if (out.includes('\n')) { clearTimeout(timer); const line = out.split('\n')[0]; p.once('exit', () => resolve(line)); p.kill(); }
    });
    p.on('error', reject);
  });
}

function dirFrom(line, label) {
  const m = line.match(new RegExp(label + '=([^,]+)'));
  assert.ok(m, `start-up line names its ${label} folder: ${line}`);
  return m[1];
}

function assertHasMarkdown(dir, what) {
  assert.ok(fs.existsSync(dir), `${what} folder exists: ${dir}`);
  const md = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  assert.ok(md.length > 0, `${what} folder has .md files: ${dir}`);
}

test('critique server finds the editor when run from the repo', async () => {
  const line = await startupLine('critique-server.js', { PORT: '3296' });
  const editor = dirFrom(line, 'editor');
  assertHasMarkdown(editor, 'editor');
  assert.ok(fs.existsSync(path.join(editor, 'rules.md')), 'editor has rules.md');
});

test('coach server finds the editor and the wiki when run from the repo', async () => {
  const line = await startupLine('coach-server.js', { COACH_PORT: '3297' });
  assertHasMarkdown(dirFrom(line, 'editor'), 'editor');
  assertHasMarkdown(dirFrom(line, 'wiki'), 'wiki');
});
