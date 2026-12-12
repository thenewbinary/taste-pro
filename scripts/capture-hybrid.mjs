#!/usr/bin/env node
/**
 * capture-hybrid.mjs — Single-session Chrome CDP hybrid extractor for /taste-pro
 *
 * Captures in one pass:
 *   1. Static computed tokens, slices, mobile view, and hover deltas (via scripts/measure.mjs)
 *   2. 30fps human-speed smooth scroll recording (inputs/video/scroll.mp4)
 *   3. 23-checkpoint live DOM & scroll telemetry (sections-map.json, dom-flow.json,
 *      dom-flow-summary.json, hover-telemetry.json, keyframes/sec-01..08.png)
 *
 * Usage:
 *   node capture-hybrid.mjs <url> <out-dir> [--viewport 1440x800] [--checkpoints 23] [--scroll-seconds 32] [--port 9240]
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { viewport: '1440x800', checkpoints: 23, scrollSeconds: 32, port: 9240 };
  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--viewport') opts.viewport = argv[++i];
    else if (a === '--checkpoints') opts.checkpoints = Number(argv[++i]);
    else if (a === '--scroll-seconds') opts.scrollSeconds = Number(argv[++i]);
    else if (a === '--port') opts.port = Number(argv[++i]);
    else positional.push(a);
  }
  if (positional.length < 2) {
    console.error('Usage: node capture-hybrid.mjs <url> <out-dir> [--viewport 1440x800] [--checkpoints 23] [--scroll-seconds 32]');
    process.exit(1);
  }
  const [vw, vh] = opts.viewport.split('x').map(Number);
  return { url: positional[0], outDir: path.resolve(positional[1]), vw, vh, ...opts };
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const hit = candidates.find((c) => fs.existsSync(c));
  if (!hit) throw new Error('Chrome/Chromium not found. Set CHROME_PATH.');
  return hit;
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDebugTarget(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error(`Chrome CDP on port ${port} did not become ready within ${timeoutMs}ms`);
}

async function runStaticMeasure(url, staticDir) {
  fs.mkdirSync(staticDir, { recursive: true });
  const measureScript = path.join(__dirname, 'measure.mjs');
  console.log('[1/3] Running static computed-style & slice capture...');
  const res = spawnSync(process.execPath, [measureScript, 'site', url, staticDir], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.warn(`[warn] measure.mjs exited with status ${res.status}; continuing with CDP telemetry & scroll capture.`);
  }
}

async function main() {
  const cfg = parseArgs(process.argv);
  const staticDir = path.join(cfg.outDir, 'inputs', 'static');
  const videoDir = path.join(cfg.outDir, 'inputs', 'video');
  const framesDir = path.join(videoDir, '_frames');
  const telemetryDir = path.join(cfg.outDir, 'inputs', 'telemetry');
  const keyframesDir = path.join(telemetryDir, 'keyframes');
  const profileDir = path.join(cfg.outDir, '.chrome-profile');

  for (const d of [staticDir, videoDir, framesDir, telemetryDir, keyframesDir, profileDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  await runStaticMeasure(cfg.url, staticDir);

  console.log('[2/3] Launching visible Chrome for unified scroll-video + DOM telemetry pass...');
  const chromeBin = findChrome();
  const chrome = spawn(chromeBin, [
    `--remote-debugging-port=${cfg.port}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${cfg.vw},${cfg.vh + 120}`,
    '--window-position=80,80',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp;
  try {
    const wsUrl = await waitForDebugTarget(cfg.port);
    cdp = new CDPClient(wsUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: cfg.vw, height: cfg.vh, deviceScaleFactor: 1, mobile: false,
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });

    await cdp.send('Page.navigate', { url: cfg.url });
    await sleep(4000);
    await cdp.send('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true });

    // Detect engines & map top-level sections
    const { result: metaRes } = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const libs = [];
        if (window.gsap) libs.push({ name: 'GSAP', version: window.gsap.version || 'detected' });
        if (window.ScrollTrigger) libs.push({ name: 'ScrollTrigger', triggers: window.ScrollTrigger.getAll ? window.ScrollTrigger.getAll().length : null });
        if (window.Lenis || document.documentElement.classList.contains('lenis')) libs.push({ name: 'Lenis' });
        if (window.Swiper || document.querySelector('.swiper')) libs.push({ name: 'Swiper' });
        if (window.Webflow) libs.push({ name: 'Webflow' });
        const pageHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        const candidates = [...document.querySelectorAll('header, main > section, main > div, body > section, footer')];
        const sections = candidates
          .map((el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              tag: el.tagName.toLowerCase(),
              id: el.id || null,
              className: typeof el.className === 'string' ? el.className.slice(0, 80) : null,
              y: Math.round((r.top + window.scrollY) * 100) / 100,
              height: Math.round(r.height * 100) / 100,
              background: cs.backgroundColor,
              position: cs.position,
              role: el.getAttribute('aria-label') || el.id || el.tagName.toLowerCase(),
            };
          })
          .filter((s) => s.height >= 40)
          .sort((a, b) => a.y - b.y);
        return { pageHeight, viewport: { w: window.innerWidth, h: window.innerHeight }, libraries: libs, sections };
      })()`,
    });
    const meta = metaRes.value;
    fs.writeFileSync(path.join(telemetryDir, 'sections-map.json'), JSON.stringify(meta.sections, null, 2));

    // Probe rest -> hover deltas on primary nav/CTA links
    const { result: targetsRes } = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const els = [...document.querySelectorAll('header a, header button, nav a, nav button, main a, main button')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= 30 && r.height >= 16 && r.top >= 0 && r.bottom <= window.innerHeight;
          })
          .slice(0, 8);
        return els.map((el, idx) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            index: idx,
            text: (el.innerText || '').trim().slice(0, 48),
            rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
            rest: { color: cs.color, bg: cs.backgroundColor, border: cs.borderColor, transform: cs.transform, opacity: cs.opacity },
          };
        });
      })()`,
    });

    const hoverTelemetry = [];
    for (const item of targetsRes.value || []) {
      const cx = item.rect.x + item.rect.w / 2;
      const cy = item.rect.y + item.rect.h / 2;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
      await sleep(320);
      const { result: hovRes } = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const el = document.elementFromPoint(${cx}, ${cy});
          if (!el) return null;
          const target = el.closest('a,button') || el;
          const cs = getComputedStyle(target);
          return { color: cs.color, bg: cs.backgroundColor, border: cs.borderColor, transform: cs.transform, opacity: cs.opacity };
        })()`,
      });
      hoverTelemetry.push({ ...item, hovered: hovRes.value });
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    fs.writeFileSync(path.join(telemetryDir, 'hover-telemetry.json'), JSON.stringify(hoverTelemetry, null, 2));

    // Start CDP screencast for smooth scroll.mp4 while sampling DOM checkpoints
    let frameIndex = 0;
    const frameTimes = [];
    cdp.on('Page.screencastFrame', async (params) => {
      const idx = ++frameIndex;
      frameTimes.push(params.metadata?.timestamp || Date.now() / 1000);
      fs.writeFileSync(path.join(framesDir, `f-${String(idx).padStart(5, '0')}.jpg`), Buffer.from(params.data, 'base64'));
      try { await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }); } catch {}
    });

    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 86, maxWidth: cfg.vw, maxHeight: cfg.vh, everyNthFrame: 1 });
    await sleep(1200); // hold hero cleanly

    const maxScroll = Math.max(0, meta.pageHeight - cfg.vh);
    const totalSteps = Math.max(cfg.checkpoints * 4, 80);
    const stepDelay = Math.max(40, Math.round(((cfg.scrollSeconds - 2) * 1000) / totalSteps));
    const checkpointEvery = Math.max(1, Math.floor(totalSteps / (cfg.checkpoints - 1)));
    const keyframeEvery = Math.max(1, Math.floor(totalSteps / 7));
    const checkpoints = [];
    let keyframeCount = 0;

    for (let step = 0; step <= totalSteps; step++) {
      const scrollY = Math.round((maxScroll * step) / totalSteps);
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo(0, ${scrollY})` });
      await sleep(stepDelay);

      if (step % checkpointEvery === 0 || step === totalSteps) {
        const { result: snapRes } = await cdp.send('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => {
            const header = document.querySelector('header, nav');
            const hcs = header ? getComputedStyle(header) : null;
            const hr = header ? header.getBoundingClientRect() : null;
            const stickyOrFixed = [...document.querySelectorAll('*')]
              .filter((el) => {
                const pos = getComputedStyle(el).position;
                if (pos !== 'fixed' && pos !== 'sticky') return false;
                const r = el.getBoundingClientRect();
                return r.width > 20 && r.height > 12;
              })
              .slice(0, 24)
              .map((el) => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return {
                  selector: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''),
                  pos: cs.position,
                  top: Math.round(r.top * 10) / 10,
                  height: Math.round(r.height * 10) / 10,
                  opacity: cs.opacity,
                  transform: cs.transform,
                };
              });
            return {
              scrollY: Math.round(window.scrollY),
              header: header ? { y: Math.round(hr.top), h: Math.round(hr.height), pos: hcs.position, bg: hcs.backgroundColor, radius: hcs.borderRadius, opacity: hcs.opacity } : null,
              stickyOrFixed,
            };
          })()`,
        });
        checkpoints.push(snapRes.value);
      }

      if ((step % keyframeEvery === 0 || step === totalSteps) && keyframeCount < 8) {
        keyframeCount++;
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(keyframesDir, `sec-0${keyframeCount}.png`), Buffer.from(shot.data, 'base64'));
      }
    }

    await sleep(1000);
    await cdp.send('Page.stopScreencast');

    // Derive pin ranges
    const pinMap = new Map();
    for (const cp of checkpoints) {
      for (const node of cp.stickyOrFixed) {
        const prev = pinMap.get(node.selector);
        if (!prev) pinMap.set(node.selector, { selector: node.selector, pos: node.pos, startY: cp.scrollY, endY: cp.scrollY, samples: 1 });
        else { prev.endY = cp.scrollY; prev.samples++; }
      }
    }
    const pins = [...pinMap.values()].filter((p) => p.samples >= 2);

    const domFlow = {
      url: cfg.url,
      pageHeight: meta.pageHeight,
      viewport: meta.viewport,
      libraries: meta.libraries,
      checkpointCount: checkpoints.length,
      checkpoints,
      derived: { pins: { sampled: pins } },
    };
    const domFlowSummary = {
      url: cfg.url,
      pageHeight: meta.pageHeight,
      libraries: meta.libraries,
      checkpointCount: checkpoints.length,
      headerTimeline: checkpoints.map((c) => ({ scrollY: c.scrollY, ...(c.header || {}) })),
      stickyOrFixedElements: pins.map((p) => ({ selector: p.selector, pos: p.pos, scrollRange: [p.startY, p.endY] })),
    };

    fs.writeFileSync(path.join(telemetryDir, 'dom-flow.json'), JSON.stringify(domFlow, null, 2));
    fs.writeFileSync(path.join(telemetryDir, 'dom-flow-summary.json'), JSON.stringify(domFlowSummary, null, 2));

    console.log(`[3/3] Encoding ${frameIndex} frames into inputs/video/scroll.mp4...`);
    const fps = frameIndex > 2 ? Math.max(5, Math.min(30, Math.round(frameIndex / cfg.scrollSeconds))) : 15;
    const mp4Path = path.join(videoDir, 'scroll.mp4');
    const ff = spawnSync('ffmpeg', [
      '-y', '-framerate', String(fps),
      '-i', path.join(framesDir, 'f-%05d.jpg'),
      '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30',
      mp4Path,
    ], { stdio: 'inherit' });
    if (ff.status !== 0) throw new Error('ffmpeg encoding failed');
    fs.rmSync(framesDir, { recursive: true, force: true });

    console.log(`Done! Hybrid capture saved to ${cfg.outDir}`);
    console.log(`Next step: rea-video decompose "${mp4Path}" --out "${path.join(videoDir, 'rea-video')}" --lang en --vlm`);
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill('SIGTERM'); } catch {}
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
