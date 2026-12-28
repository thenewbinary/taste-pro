#!/usr/bin/env node
/**
 * capture-hybrid.mjs — Single-session Chrome CDP hybrid extractor for /taste-pro
 *
 * Captures in one pass:
 *   1. Static computed tokens, slices, mobile view, and whole-page hover states/shots (via scripts/measure.mjs)
 *   2. 30fps human-speed bidirectional smooth scroll recording (down + back up -> inputs/video/scroll.mp4)
 *   3. Bidirectional live DOM & scroll telemetry with down-vs-up header comparison
 *      (sections-map.json, dom-flow.json, dom-flow-summary.json, keyframes/sec-01..08.png)
 *   4. Whole-page hover telemetry run cleanly after scroll capture
 *      (hover-telemetry.json array + hover-summary.json summary/skipped items)
 *
 * Usage:
 *   node capture-hybrid.mjs <url> <out-dir> [--viewport 1440x800] [--checkpoints 23] [--scroll-seconds 32] [--port 9240]
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeWholePageHovers } from './hover-probe.mjs';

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
  console.log('[1/4] Running static computed-style, slice, and whole-page hover capture...');
  const res = spawnSync(process.execPath, [measureScript, 'site', url, staticDir], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.warn(`[warn] measure.mjs exited with status ${res.status}; continuing with CDP telemetry & scroll capture.`);
  }
}

function normalizeTransform(t) {
  if (!t || t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)' || t === 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)') {
    return 'none';
  }
  return t;
}

function summarizeDirectionHeaders(list) {
  const headers = list.map((c) => c.header).filter(Boolean);
  if (!headers.length) {
    return {
      samples: 0,
      visibleCount: 0,
      hiddenCount: 0,
      minHeight: null,
      maxHeight: null,
      minOpacity: null,
      maxOpacity: null,
      transforms: [],
      visibilities: [],
    };
  }
  const heights = headers.map((h) => h.height);
  const opacities = headers.map((h) => parseFloat(h.opacity)).filter(Number.isFinite);
  return {
    samples: headers.length,
    visibleCount: headers.filter((h) => h.visible).length,
    hiddenCount: headers.filter((h) => !h.visible).length,
    minHeight: Math.min(...heights),
    maxHeight: Math.max(...heights),
    minOpacity: opacities.length ? Math.round(Math.min(...opacities) * 1000) / 1000 : null,
    maxOpacity: opacities.length ? Math.round(Math.max(...opacities) * 1000) / 1000 : null,
    transforms: [...new Set(headers.map((h) => h.transform))],
    visibilities: [...new Set(headers.map((h) => h.visibility))],
  };
}

function buildHeaderComparison(checkpoints) {
  const down = checkpoints.filter((c) => c.direction === 'down');
  const up = checkpoints.filter((c) => c.direction === 'up');
  const firstHeader = checkpoints.find((c) => c.header)?.header || null;

  if (!firstHeader) {
    return {
      present: false,
      selector: null,
      behavior: 'none',
      hidOnDown: false,
      firstHiddenDownScrollY: null,
      reappearedOnUp: false,
      firstReappearedUpScrollY: null,
      comparedCheckpoints: 0,
      diffCheckpointCount: 0,
      changedFields: [],
      downSummary: summarizeDirectionHeaders(down),
      upSummary: summarizeDirectionHeaders(up),
      diffsByScrollY: [],
    };
  }

  const downVisibleAtTop = Boolean(down[0]?.header?.visible);
  const firstHiddenDown = down.find((c) => c.scrollY > 0 && c.header && !c.header.visible) || null;
  const hidOnDown = downVisibleAtTop && Boolean(firstHiddenDown);

  const diffsByScrollY = [];
  const allChangedFields = new Set();
  let comparedCheckpoints = 0;
  let firstReappearedUpScrollY = null;
  let midPageReappeared = false;
  let anyMidPageVisibleDown = false;
  let anyMidPageVisibleUp = false;

  // Compare matched scrollY checkpoints (within 2px tolerance) between down and up passes
  for (const dcp of down) {
    if (!dcp.header) continue;
    let bestUp = null;
    let bestDist = Infinity;
    for (const ucp of up) {
      if (!ucp.header) continue;
      const dist = Math.abs(ucp.scrollY - dcp.scrollY);
      if (dist <= 2 && dist < bestDist) {
        bestDist = dist;
        bestUp = ucp;
      }
    }
    if (!bestUp) continue;
    comparedCheckpoints++;

    const dh = dcp.header;
    const uh = bestUp.header;
    if (dcp.scrollY > 0) {
      if (dh.visible) anyMidPageVisibleDown = true;
      if (uh.visible) anyMidPageVisibleUp = true;
    }

    const changed = [];
    if (dh.visible !== uh.visible) changed.push('visible');
    if (Math.abs(uh.height - dh.height) >= 1) changed.push('height');
    if (normalizeTransform(uh.transform) !== normalizeTransform(dh.transform)) changed.push('transform');
    const dOp = parseFloat(dh.opacity);
    const uOp = parseFloat(uh.opacity);
    if (Number.isFinite(dOp) && Number.isFinite(uOp) && Math.abs(uOp - dOp) >= 0.02) changed.push('opacity');
    if (dh.visibility !== uh.visibility) changed.push('visibility');
    if (
      dh.rect &&
      uh.rect &&
      (Math.abs(uh.rect.top - dh.rect.top) >= 1 ||
        Math.abs(uh.rect.bottom - dh.rect.bottom) >= 1 ||
        Math.abs(uh.rect.left - dh.rect.left) >= 1 ||
        Math.abs(uh.rect.width - dh.rect.width) >= 1 ||
        Math.abs(uh.rect.height - dh.rect.height) >= 1)
    ) {
      changed.push('rect');
    }
    if (dh.bg !== uh.bg) changed.push('bg');
    if (dh.pos !== uh.pos) changed.push('pos');

    const reappearedHere = dcp.scrollY > 0 && !dh.visible && uh.visible;
    if (reappearedHere) {
      midPageReappeared = true;
      // The upward pass descends from maxScroll to 0, so the highest scrollY is chronologically earliest
      if (firstReappearedUpScrollY === null || bestUp.scrollY > firstReappearedUpScrollY) {
        firstReappearedUpScrollY = bestUp.scrollY;
      }
    }

    if (changed.length) {
      for (const f of changed) allChangedFields.add(f);
      diffsByScrollY.push({
        scrollY: dcp.scrollY,
        upScrollY: bestUp.scrollY,
        hidOnDown: !dh.visible,
        reappearedOnUp: reappearedHere,
        changedFields: changed,
        down: {
          visible: dh.visible,
          height: dh.height,
          transform: dh.transform,
          opacity: dh.opacity,
          visibility: dh.visibility,
          bg: dh.bg,
          pos: dh.pos,
          rect: dh.rect,
        },
        up: {
          visible: uh.visible,
          height: uh.height,
          transform: uh.transform,
          opacity: uh.opacity,
          visibility: uh.visibility,
          bg: uh.bg,
          pos: uh.pos,
          rect: uh.rect,
        },
        deltas: {
          height: Math.round((uh.height - dh.height) * 10) / 10,
          opacity: Number.isFinite(dOp) && Number.isFinite(uOp) ? Math.round((uOp - dOp) * 1000) / 1000 : null,
          rectTop: dh.rect && uh.rect ? Math.round((uh.rect.top - dh.rect.top) * 10) / 10 : null,
          rectBottom: dh.rect && uh.rect ? Math.round((uh.rect.bottom - dh.rect.bottom) * 10) / 10 : null,
          rectHeight: dh.rect && uh.rect ? Math.round((uh.rect.height - dh.rect.height) * 10) / 10 : null,
        },
      });
    }
  }

  let behavior = 'sticky-consistent';
  if (hidOnDown && midPageReappeared) {
    behavior = 'hide-on-down-show-on-up';
  } else if (diffsByScrollY.length > 0) {
    behavior = 'morphs-by-direction';
  } else if (!anyMidPageVisibleDown && !anyMidPageVisibleUp && hidOnDown) {
    behavior = 'scrolls-away';
  }

  return {
    present: true,
    selector: firstHeader.selector || null,
    behavior,
    hidOnDown,
    firstHiddenDownScrollY: firstHiddenDown ? firstHiddenDown.scrollY : null,
    reappearedOnUp: midPageReappeared,
    firstReappearedUpScrollY,
    comparedCheckpoints,
    diffCheckpointCount: diffsByScrollY.length,
    changedFields: [...allChangedFields],
    downSummary: summarizeDirectionHeaders(down),
    upSummary: summarizeDirectionHeaders(up),
    diffsByScrollY,
  };
}

function buildCheckpointSteps(stepsPerDirection, checkpointCount) {
  const set = new Set([0, stepsPerDirection]);
  const target = Math.max(2, checkpointCount);
  for (let i = 1; i < target - 1; i++) {
    set.add(Math.round((stepsPerDirection * i) / (target - 1)));
  }
  return set;
}

async function sampleCheckpoint(cdp, direction) {
  const { result: snapRes } = await cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const round1 = (n) => Math.round(n * 10) / 10;
      const compactSelector = (el) =>
        el.tagName.toLowerCase() +
        (el.id ? '#' + el.id : '') +
        (typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.')
          : '');
      let header = window.__tastePrimaryHeader;
      if (!header || !header.isConnected) {
        header = document.querySelector('header, [role="banner"], nav');
        window.__tastePrimaryHeader = header;
      }
      const hcs = header ? getComputedStyle(header) : null;
      const hr = header ? header.getBoundingClientRect() : null;
      const headerVisible = Boolean(
        header &&
        hcs.display !== 'none' &&
        hcs.visibility !== 'hidden' &&
        hcs.visibility !== 'collapse' &&
        parseFloat(hcs.opacity) > 0.05 &&
        hr.width > 0 &&
        hr.height > 0 &&
        hr.bottom > 1 &&
        hr.top < window.innerHeight - 1
      );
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
            selector: compactSelector(el),
            pos: cs.position,
            top: round1(r.top),
            height: round1(r.height),
            opacity: cs.opacity,
            transform: cs.transform,
          };
        });
      return {
        direction: ${JSON.stringify(direction)},
        scrollY: Math.round(window.scrollY),
        header: header
          ? {
              y: Math.round(hr.top),
              h: Math.round(hr.height),
              pos: hcs.position,
              bg: hcs.backgroundColor,
              radius: hcs.borderRadius,
              opacity: hcs.opacity,
              selector: compactSelector(header),
              height: round1(hr.height),
              transform: hcs.transform,
              visibility: hcs.visibility,
              display: hcs.display,
              pointerEvents: hcs.pointerEvents,
              visible: headerVisible,
              rect: {
                top: round1(hr.top),
                bottom: round1(hr.bottom),
                left: round1(hr.left),
                right: round1(hr.right),
                width: round1(hr.width),
                height: round1(hr.height),
              },
            }
          : null,
        stickyOrFixed,
      };
    })()`,
  });
  return snapRes.value;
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

  console.log('[2/4] Launching Chrome for bidirectional scroll-video + DOM telemetry pass...');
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
    '--blink-settings=primaryPointerType=4,primaryHoverType=2,availablePointerTypes=4,availableHoverTypes=2',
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

    // Detect engines, map top-level sections, and lock onto the primary header element at y=0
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

        // Lock onto primary top header/nav before scrolling so hide-on-down headers are tracked consistently
        const vw = window.innerWidth;
        const headerEls = [...document.querySelectorAll('header, [role="banner"], nav')].filter((el) => {
          const cs = getComputedStyle(el);
          if (cs.display === 'none') return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const topLevel = headerEls.filter((el) => !el.closest('main, article, footer, aside'));
        const pool = topLevel.length ? topLevel : headerEls;
        const primary =
          pool.find((el) => {
            const pos = getComputedStyle(el).position;
            const r = el.getBoundingClientRect();
            return (pos === 'fixed' || pos === 'sticky') && r.width >= vw * 0.4 && r.top <= 160;
          }) ||
          pool.find((el) => el.getBoundingClientRect().width >= vw * 0.4 && el.getBoundingClientRect().top <= 200) ||
          pool[0] ||
          null;
        window.__tastePrimaryHeader = primary;

        return { pageHeight, viewport: { w: window.innerWidth, h: window.innerHeight }, libraries: libs, sections };
      })()`,
    });
    const meta = metaRes.value;
    fs.writeFileSync(path.join(telemetryDir, 'sections-map.json'), JSON.stringify(meta.sections, null, 2));

    // Keep pointer off-viewport so nothing is hovered during scroll recording
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -1, y: -1 });

    // Start CDP screencast for smooth bidirectional scroll.mp4 while sampling DOM checkpoints
    let frameIndex = 0;
    cdp.on('Page.screencastFrame', async (params) => {
      const idx = ++frameIndex;
      fs.writeFileSync(path.join(framesDir, `f-${String(idx).padStart(5, '0')}.jpg`), Buffer.from(params.data, 'base64'));
      try { await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }); } catch {}
    });

    const recordStartMs = Date.now();
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 86, maxWidth: cfg.vw, maxHeight: cfg.vh, everyNthFrame: 1 });
    await sleep(1000); // hold hero cleanly

    const maxScroll = Math.max(0, meta.pageHeight - cfg.vh);
    const downCheckpointTarget = Math.max(2, cfg.checkpoints);
    const stepsPerDirection = maxScroll === 0 ? 1 : Math.max((downCheckpointTarget - 1) * 4, 48);
    const checkpointSteps = buildCheckpointSteps(stepsPerDirection, downCheckpointTarget);
    const activeMs = Math.max(4000, (cfg.scrollSeconds - 2.5) * 1000);
    const stepDelay = Math.max(40, Math.round(activeMs / (stepsPerDirection * 2)));
    const keyframeEvery = Math.max(1, Math.floor(stepsPerDirection / 7));
    const checkpoints = [];
    let keyframeCount = 0;

    // Pass 1: Scroll DOWN from top (0) to bottom (maxScroll)
    for (let step = 0; step <= stepsPerDirection; step++) {
      const scrollY = Math.round((maxScroll * step) / stepsPerDirection);
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo({ top: ${scrollY}, left: 0, behavior: 'instant' })` });
      await sleep(stepDelay);

      if (checkpointSteps.has(step)) {
        checkpoints.push(await sampleCheckpoint(cdp, 'down'));
      }

      if ((step % keyframeEvery === 0 || step === stepsPerDirection) && keyframeCount < 8) {
        keyframeCount++;
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(keyframesDir, `sec-0${keyframeCount}.png`), Buffer.from(shot.data, 'base64'));
      }
    }

    await sleep(700); // hold bottom cleanly before reversing direction

    // Pass 2: Scroll UP from bottom back to top (0)
    for (let step = stepsPerDirection - 1; step >= 0; step--) {
      const scrollY = Math.round((maxScroll * step) / stepsPerDirection);
      await cdp.send('Runtime.evaluate', { expression: `window.scrollTo({ top: ${scrollY}, left: 0, behavior: 'instant' })` });
      await sleep(stepDelay);

      if (checkpointSteps.has(step)) {
        checkpoints.push(await sampleCheckpoint(cdp, 'up'));
      }
    }

    await sleep(800); // hold top cleanly at end of return scroll
    await cdp.send('Page.stopScreencast');
    const recordEndMs = Date.now();
    await cdp.send('Runtime.evaluate', { expression: 'delete window.__tastePrimaryHeader' });

    // Derive pin ranges across full bidirectional pass using min/max scrollY
    const pinMap = new Map();
    for (const cp of checkpoints) {
      for (const node of cp.stickyOrFixed) {
        const prev = pinMap.get(node.selector);
        if (!prev) {
          pinMap.set(node.selector, { selector: node.selector, pos: node.pos, startY: cp.scrollY, endY: cp.scrollY, samples: 1 });
        } else {
          prev.startY = Math.min(prev.startY, cp.scrollY);
          prev.endY = Math.max(prev.endY, cp.scrollY);
          prev.samples++;
        }
      }
    }
    const pins = [...pinMap.values()].filter((p) => p.samples >= 2);
    const headerComparison = buildHeaderComparison(checkpoints);

    // Run whole-page hover probe cleanly AFTER scroll capture so scroll video is undisturbed
    console.log('[3/4] Running whole-page hover probe (after scroll capture)...');
    const hoverTelemetry = await probeWholePageHovers((method, params) => cdp.send(method, params), {
      minHoverWaitMs: 110,
      maxWaitMs: 350,
    });
    const hoverSummary = {
      url: hoverTelemetry.url,
      viewport: hoverTelemetry.viewport,
      ...hoverTelemetry.summary,
      skippedItems: hoverTelemetry.skipped,
    };

    // Preserve hover-telemetry.json as a top-level array for backwards compatibility;
    // emit explicit found/hovered/skipped + skippedItems in hover-summary.json and dom-flow*.json
    fs.writeFileSync(path.join(telemetryDir, 'hover-telemetry.json'), JSON.stringify(hoverTelemetry.hovered, null, 2));
    fs.writeFileSync(path.join(telemetryDir, 'hover-summary.json'), JSON.stringify(hoverSummary, null, 2));

    const domFlow = {
      url: cfg.url,
      pageHeight: meta.pageHeight,
      viewport: meta.viewport,
      libraries: meta.libraries,
      checkpointCount: checkpoints.length,
      downCheckpointCount: checkpoints.filter((c) => c.direction === 'down').length,
      upCheckpointCount: checkpoints.filter((c) => c.direction === 'up').length,
      checkpoints,
      derived: {
        pins: { sampled: pins },
        headerComparison,
        hoverSummary,
      },
    };
    const domFlowSummary = {
      url: cfg.url,
      pageHeight: meta.pageHeight,
      libraries: meta.libraries,
      checkpointCount: checkpoints.length,
      downCheckpointCount: domFlow.downCheckpointCount,
      upCheckpointCount: domFlow.upCheckpointCount,
      headerComparison,
      hoverSummary,
      headerTimeline: checkpoints.map((c) => ({ direction: c.direction, scrollY: c.scrollY, ...(c.header || {}) })),
      stickyOrFixedElements: pins.map((p) => ({ selector: p.selector, pos: p.pos, scrollRange: [p.startY, p.endY] })),
    };

    fs.writeFileSync(path.join(telemetryDir, 'dom-flow.json'), JSON.stringify(domFlow, null, 2));
    fs.writeFileSync(path.join(telemetryDir, 'dom-flow-summary.json'), JSON.stringify(domFlowSummary, null, 2));
    console.log(
      `Scroll telemetry: ${domFlow.downCheckpointCount} down + ${domFlow.upCheckpointCount} up checkpoints; ` +
      `header behavior=${headerComparison.behavior} (diffs=${headerComparison.diffCheckpointCount}/${headerComparison.comparedCheckpoints})`,
    );
    const hs = hoverTelemetry.summary;
    const skipStr = Object.entries(hs.skippedByReason).map(([k, v]) => `${k}=${v}`).join(', ');
    console.log(`Hover telemetry: found=${hs.found}, hovered=${hs.hovered}, skipped=${hs.skipped}${skipStr ? ` (${skipStr})` : ''}, changed=${hs.changedCount}, revealed=${hs.revealedCount}`);

    console.log(`[4/4] Encoding ${frameIndex} frames into inputs/video/scroll.mp4...`);
    const actualSec = Math.max(1, (recordEndMs - recordStartMs) / 1000);
    const fps = frameIndex > 2 ? Math.max(5, Math.min(30, Math.round(frameIndex / actualSec))) : 15;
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
    if (chrome && chrome.exitCode === null) {
      const exited = new Promise((resolve) => chrome.once('exit', resolve));
      try { chrome.kill('SIGTERM'); } catch {}
      await Promise.race([exited, sleep(3000)]);
      if (chrome.exitCode === null) {
        try { chrome.kill('SIGKILL'); } catch {}
        await Promise.race([exited, sleep(1000)]);
      }
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
