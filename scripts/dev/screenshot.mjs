#!/usr/bin/env node
/**
 * Viewer screenshots via the Chrome DevTools Protocol (no npm dependencies; Node >= 22 for WebSocket).
 * Waits until no loading skeleton ([aria-busy]) remains and map tiles have loaded, reports
 * horizontal overflow, then captures the viewport. The viewer must be running (default :4200).
 *
 *   node scripts/dev/screenshot.mjs <outDir> "<path>|<width>|<height>|<file.png>|<maxWaitMs>[|<scrollToCss>[|<actions>]]" ...
 *
 * actions, separated by ">>": a CSS selector to click ("css~text" picks the element whose title or
 * text contains text), "hover:<css>" (mouse to the widest match), "select:<index>=<value>" (set the
 * index-th <select>), "type:<css>=<text>" (put text into an input as typing would; the text is not
 * printed). Env: CHROME (browser binary; on Windows e.g.
 * "C:\Program Files\Google\Chrome\Application\chrome.exe"), BASE_URL (default http://localhost:4200),
 * FULL_PAGE=1 (capture the whole page, not only the viewport: the page is scrolled through once
 * first, so images and maps below the fold have loaded).
 * Example: node scripts/dev/screenshot.mjs /tmp/shots "/lakes/GL086925E27898N|1440|900|imja.png|120000|.history|hover:rect.band"
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const CH = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE_URL ?? 'http://localhost:4200';
const FULL_PAGE = process.env.FULL_PAGE === '1';
const [outDir, ...jobs] = process.argv.slice(2); // jobs: path|width|height|name|maxWaitMs
const port = 9333;
mkdirSync(outDir, { recursive: true });
const prof = mkdtempSync(join(tmpdir(), 'sachet-shot-'));
const chrome = spawn(CH, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${prof}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver; for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(200); } }
const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr, awaitPromise = false) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise })).result?.result?.value;
await send('Page.enable'); await send('Runtime.enable');
for (const job of jobs) {
  const [path, w, h, name, maxWait, scrollTo, clickSel] = job.split('|');
  await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${BASE}${path}` });
  const t0 = Date.now(); let busy = true;
  await sleep(1500);
  while (Date.now() - t0 < +maxWait) {
    busy = await evalJs(`document.querySelectorAll('[aria-busy="true"]').length > 0 || !document.querySelector('.page')`);
    if (!busy) break;
    await sleep(1000);
  }
  // Lake pages: also wait for the selected scene's imagery tiles (up to maxWait).
  if (path.startsWith('/lakes/')) {
    while (Date.now() - t0 < +maxWait && !(await evalJs(`!!document.querySelector('.leaflet-tile-loaded') || !!document.querySelector('sx-error-state')`))) await sleep(1000);
  }
  if (scrollTo) { await evalJs(`document.querySelector(${JSON.stringify(scrollTo)})?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -72);`); }
  await sleep(600);
  for (const sel of (clickSel ?? '').split('>>').filter(Boolean)) {
    if (sel.startsWith('hover:')) {
      // hover:<css> — move the mouse to the centre of the widest matching element.
      const box = await evalJs(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel.slice(6))})].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0); els.sort((a, b) => b.width - a.width); const r = els[0]; return r ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
      if (box) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box[0], y: box[1] }); }
      console.log(`  hover ${sel}: ${!!box}`);
      await sleep(800);
      continue;
    }
    if (sel.startsWith('type:')) {
      // type:<css>=<text> — set an input's value and fire its input event. The text is never logged.
      const at = sel.indexOf('=');
      const css = sel.slice(5, at), text = sel.slice(at + 1);
      const ok = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(css)}); if (!el) return false; el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      console.log(`  type ${css}: ${ok}`);
      await sleep(400);
      continue;
    }
    if (sel.startsWith('select:')) {
      const [css, value] = sel.slice(7).split('=');
      const ok = await evalJs(`(() => { const el = document.querySelectorAll('select')[${Number(css)}]; if (!el) return false; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      console.log(`  select ${css}=${value}: ${ok}`);
      await sleep(3000);
      continue;
    }
    const hit = await evalJs(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(sel.split('~')[0])})]; const want = ${JSON.stringify(sel.split('~')[1] ?? '')}; const el = want ? all.find((e) => (e.title || e.textContent || '').includes(want)) : all[0]; if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`);
    console.log(`  click ${sel}: ${hit}`);
    await sleep(2500);
  }
  if (FULL_PAGE) {
    // Scroll through once so lazily loaded images below the fold load, then wait for every image (up to 20 s).
    await evalJs(`(async () => { const h = document.documentElement.scrollHeight; for (let y = 0; y < h; y += Math.max(200, window.innerHeight - 100)) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 250)); } window.scrollTo(0, 0); })()`, true);
    for (let i = 0; i < 20 && (await evalJs(`[...document.images].some((im) => !im.complete)`)); i++) await sleep(1000);
  }
  // Wait for basemap tiles to finish loading (up to 15 s).
  for (let i = 0; i < 15 && (await evalJs(`[...document.querySelectorAll('.leaflet-tile')].some((t) => !t.complete)`)); i++) await sleep(1000);
  await sleep(1500); // fonts, rendering
  const overflow = await evalJs(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  let capture = { format: 'png' };
  if (FULL_PAGE) {
    const size = (await send('Page.getLayoutMetrics')).result;
    const content = size.cssContentSize ?? size.contentSize;
    capture = { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: content.width, height: content.height, scale: 1 } };
  }
  const shot = await send('Page.captureScreenshot', capture);
  writeFileSync(`${outDir}/${name}`, Buffer.from(shot.result.data, 'base64'));
  console.log(`${name} waited ${((Date.now() - t0) / 1000).toFixed(0)}s ${busy ? 'STILL LOADING' : 'loaded'} horizontalOverflow=${overflow}px`);
}
ws.close(); chrome.kill('SIGKILL');
process.exit(0);
