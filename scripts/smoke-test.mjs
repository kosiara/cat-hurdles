#!/usr/bin/env node
// Headless smoke test: drives the game in Chrome via the DevTools Protocol
// (no puppeteer needed — uses Node's built-in WebSocket) and saves screenshots
// of the menu, the race, a hurdle knock, pause and each time of day.
//
// Usage:
//   npm run preview &          # serves dist/ on :4173
//   node scripts/smoke-test.mjs [url] [outDir]

import { mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] ?? 'http://localhost:4173/';
const OUT = process.argv[3] ?? '/tmp/hurdle-cats-smoke';
const CHROME = process.env.CHROME_BIN
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;

mkdirSync(OUT, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=/tmp/hurdle-cats-chrome-${Date.now()}`,
  '--window-size=1280,800', '--mute-audio', 'about:blank',
], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* chrome not up yet */ }
    await sleep(200);
  }
  throw new Error('Chrome debugger never came up');
}

const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
const consoleLogs = [];
const pageErrors = [];

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    consoleLogs.push(`[${msg.params.type}] ${text}`);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    pageErrors.push(msg.params.exceptionDetails.text + ' '
      + (msg.params.exceptionDetails.exception?.description ?? ''));
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, (msg) => msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result));
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expr) {
  const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  return res.result?.value;
}

async function waitFor(expr, timeoutMs = 30000, label = expr) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await evaluate(expr)) return;
    await sleep(250);
  }
  throw new Error(`Timeout waiting for: ${label}`);
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  console.log(`📸 ${name}.png`);
}

const key = (code, type = 'keydown') =>
  evaluate(`window.dispatchEvent(new KeyboardEvent('${type}', {code:'${code}'})), true`);
const tapJump = async () => { await key('Space'); await sleep(220); await key('Space', 'keyup'); };
const click = (sel) => evaluate(`document.querySelector('${sel}').click(), true`);

await send('Runtime.enable');
await send('Page.enable');

// ---- Scenario ----
console.log(`Opening ${URL_BASE}`);
await send('Page.navigate', { url: URL_BASE });
await waitFor(`document.getElementById('menu')?.classList.contains('visible')`, 40000, 'main menu');
await sleep(2500); // let the orbit camera swing round
await shot('01-menu-day');

// Cycle breed to Bengal, switch to sunset for a look.
await click('#breed-next'); await click('#breed-next');
await click('[data-tod="sunset"]');
await sleep(1200);
await shot('02-menu-sunset-siamese');

// Night + start an endless run.
await click('[data-tod="night"]');
await click('[data-mode="endless"]');
await sleep(800);
await shot('03-menu-night');

await click('#start-btn');
await sleep(1500);
await shot('04-countdown');
await waitFor(`!document.getElementById('countdown')?.classList.contains('visible')`, 15000, 'race start');

// Run: jump periodically, switch lanes.
await sleep(1200); await shot('05-race-early');
await tapJump(); await sleep(300); await shot('06-jump');
await key('KeyA'); await key('KeyA', 'keyup');
await sleep(900); await tapJump();
await sleep(1500); await key('KeyD'); await key('KeyD', 'keyup');
await shot('07-race-mid');

// Let it plough into hurdles for the physics show.
await sleep(2600); await shot('08-after-hits');

// Pause menu.
await key('Escape'); await key('Escape', 'keyup');
await sleep(400); await shot('09-pause');
await key('Escape'); await key('Escape', 'keyup');

// Keep running until results (lives run out) or timeout.
const t0 = Date.now();
while (Date.now() - t0 < 45000) {
  if (await evaluate(`document.getElementById('results')?.classList.contains('visible')`)) break;
  await tapJump();
  await sleep(1100);
}
await shot('10-results-or-late-race');

// ---- Report ----
console.log('\n--- console ---');
for (const line of consoleLogs.slice(0, 30)) console.log(line);
if (pageErrors.length) {
  console.log('\n--- PAGE ERRORS ---');
  for (const e of pageErrors) console.log(e);
  process.exitCode = 1;
} else {
  console.log('\nNo page errors ✅');
}
chrome.kill();
process.exit(process.exitCode ?? 0);
