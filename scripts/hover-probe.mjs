/**
 * hover-probe.mjs — Shared whole-page hover probe for /taste-pro
 *
 * Discovers every button, link, and button-like control across the entire document,
 * scrolls each visible target into view, dispatches pointer hover (never click/submit),
 * captures rest vs hovered computed styles (plus hover-revealed elements and optional
 * screenshots), and reports exact found/hovered/skipped counts with per-item skip reasons.
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CANDIDATE_SELECTOR = [
  'a[href]',
  'a[tabindex]',
  'header a',
  'nav a',
  'button',
  'summary',
  'input[type="button"]',
  'input[type="submit"]',
  'input[type="reset"]',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
].join(', ');

async function evalInPage(send, expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime.evaluate error');
  }
  return res.result?.value;
}

const HELPER_SCRIPT = `(() => {
  const compactSelector = (el) => {
    if (!el || !el.tagName) return 'unknown';
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    if (typeof el.className === 'string' && el.className.trim()) {
      s += '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.');
    }
    return s.slice(0, 100);
  };

  const labelOf = (el) => {
    const raw = el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '';
    return raw.replace(/\\s+/g, ' ').trim().slice(0, 80);
  };

  const round1 = (n) => Math.round(n * 10) / 10;

  const rectSummary = (r) => ({
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
  });

  const maxTransitionMs = (el) => {
    const parseDur = (val) => {
      if (!val) return 0;
      let max = 0;
      for (const part of String(val).split(',')) {
        const t = part.trim();
        const num = parseFloat(t);
        if (!Number.isFinite(num)) continue;
        const ms = t.endsWith('ms') ? num : num * 1000;
        if (ms > max) max = ms;
      }
      return max;
    };
    let best = parseDur(getComputedStyle(el).transitionDuration);
    if (el.parentElement) {
      best = Math.max(best, parseDur(getComputedStyle(el.parentElement).transitionDuration));
      for (const sib of el.parentElement.children) {
        if (sib === el) continue;
        best = Math.max(best, parseDur(getComputedStyle(sib).transitionDuration));
      }
    }
    return Math.min(350, Math.round(best));
  };

  const transitionSummary = (cs) => {
    if (!cs.transitionDuration || cs.transitionDuration === '0s') return 'no transition';
    return (
      cs.transitionProperty.slice(0, 50) +
      ' ' +
      cs.transitionDuration.split(',')[0] +
      ' ' +
      cs.transitionTimingFunction.split(/,(?![^(]*\\))/)[0]
    );
  };

  const checkStaticSkip = (el) => {
    if (!el.isConnected) return { reason: 'detached', detail: 'element removed from DOM' };
    const cs = getComputedStyle(el);
    // Walk ancestors for display:none or opacity:0
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const ccs = cur === el ? cs : getComputedStyle(cur);
      if (ccs.display === 'none') {
        return { reason: 'hidden', detail: cur === el ? 'display:none' : 'ancestor display:none' };
      }
      if (parseFloat(ccs.opacity) === 0) {
        return { reason: 'hidden', detail: cur === el ? 'opacity:0' : 'ancestor opacity:0' };
      }
    }
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return { reason: 'hidden', detail: 'visibility:' + cs.visibility };
    }
    if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath === 'inset(50%)' || cs.clipPath === 'inset(100%)') {
      return { reason: 'hidden', detail: 'visually-hidden clip' };
    }
    const r = el.getBoundingClientRect();
    const rects = el.getClientRects();
    if (rects.length === 0 || r.width < 1 || r.height < 1 || (r.width <= 1 && r.height <= 1)) {
      return { reason: 'zero-size', detail: round1(r.width) + 'x' + round1(r.height) };
    }
    if (cs.pointerEvents === 'none') {
      return { reason: 'pointer-events-none', detail: 'pointer-events:none' };
    }
    // Check if clipped to zero visible area by a non-scrollable overflow-clipping ancestor
    let visLeft = r.left;
    let visRight = r.right;
    let visTop = r.top;
    let visBottom = r.bottom;
    for (let cur = el.parentElement; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      const pcs = getComputedStyle(cur);
      const clipX = pcs.overflowX === 'hidden' || pcs.overflowX === 'clip';
      const clipY = pcs.overflowY === 'hidden' || pcs.overflowY === 'clip';
      if (clipX || clipY) {
        const pr = cur.getBoundingClientRect();
        if (clipX) {
          visLeft = Math.max(visLeft, pr.left);
          visRight = Math.min(visRight, pr.right);
        }
        if (clipY) {
          visTop = Math.max(visTop, pr.top);
          visBottom = Math.min(visBottom, pr.bottom);
        }
        if (visRight - visLeft < 1 || visBottom - visTop < 1) {
          return { reason: 'clipped', detail: 'clipped by ' + compactSelector(cur) };
        }
      }
    }
    return null;
  };

  const isInFixedContainer = (el) => {
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (getComputedStyle(cur).position === 'fixed') return true;
    }
    return false;
  };

  const readStyles = (el) => {
    const cs = getComputedStyle(el);
    const base = {
      color: cs.color,
      bg: cs.backgroundColor,
      border: cs.borderColor,
      borderWidth: cs.borderTopWidth,
      outline: cs.outline,
      boxShadow: cs.boxShadow,
      textDecoration: cs.textDecorationLine,
      transform: cs.transform,
      opacity: cs.opacity,
      cursor: cs.cursor,
    };
    const svg = el.querySelector('svg path, svg circle, svg rect, svg line, svg polyline, svg polygon, svg');
    if (svg) {
      const scs = getComputedStyle(svg);
      base.svg = {
        fill: scs.fill,
        stroke: scs.stroke,
        strokeWidth: scs.strokeWidth,
        strokeDashoffset: scs.strokeDashoffset,
        transform: scs.transform,
        opacity: scs.opacity,
      };
    }
    return base;
  };

  const snapshotHiddenCandidates = (el) => {
    const seen = new Set();
    const hidden = [];
    const consider = (node) => {
      if (!node || node === el || node.nodeType !== 1 || seen.has(node)) return;
      seen.add(node);
      const cs = getComputedStyle(node);
      const isHidden = cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05;
      if (isHidden) hidden.push(node);
    };
    // 1. Target's own descendants (nested tooltips, badges, dropdown panels)
    for (const node of el.querySelectorAll('*')) consider(node);
    // 2. Sibling/parent-scoped nodes without any arbitrary count cap
    const scope = el.parentElement;
    if (scope && scope !== document.body && scope !== document.documentElement) {
      for (const node of scope.querySelectorAll('*')) consider(node);
    }
    // 3. Elements referenced by aria-controls / aria-describedby (e.g. body-mounted tooltips/popovers)
    for (const attr of ['aria-controls', 'aria-describedby']) {
      const ids = (el.getAttribute(attr) || '').trim().split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const ref = document.getElementById(id);
        if (ref) {
          consider(ref);
          for (const desc of ref.querySelectorAll('*')) consider(desc);
        }
      }
    }
    return hidden;
  };

  const findHittablePoint = (el) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rawRects = [...el.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1);
    const rects = rawRects.length ? rawRects : [el.getBoundingClientRect()];
    const visibleRects = rects.filter((r) => r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw);
    if (!visibleRects.length) return { status: 'offscreen' };

    const points = [];
    for (const r of visibleRects.slice(0, 3)) {
      const left = Math.max(0, r.left);
      const right = Math.min(vw, r.right);
      const top = Math.max(0, r.top);
      const bottom = Math.min(vh, r.bottom);
      if (right - left < 1 || bottom - top < 1) continue;
      const cx = (left + right) / 2;
      const cy = (top + bottom) / 2;
      points.push([cx, cy]);
      if (points.length === 1) {
        const w = right - left;
        const h = bottom - top;
        points.push(
          [left + w * 0.25, cy],
          [left + w * 0.75, cy],
          [cx, top + h * 0.25],
          [cx, top + h * 0.75],
        );
      }
    }

    let firstBlocker = null;
    for (const [px, py] of points) {
      const x = Math.max(1, Math.min(vw - 1, px));
      const y = Math.max(1, Math.min(vh - 1, py));
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit))) {
        return { status: 'hit', x: round1(x), y: round1(y) };
      }
      if (!firstBlocker && hit) firstBlocker = hit;
    }
    return {
      status: 'occluded',
      detail: firstBlocker ? 'covered by ' + compactSelector(firstBlocker) : 'elementFromPoint returned null',
    };
  };

  window.__tasteHoverUtil = {
    compactSelector,
    labelOf,
    rectSummary,
    maxTransitionMs,
    transitionSummary,
    checkStaticSkip,
    isInFixedContainer,
    readStyles,
    snapshotHiddenCandidates,
    findHittablePoint,
  };
})()`;

function computeChangedProps(rest, hovered) {
  const changed = [];
  for (const key of ['color', 'bg', 'border', 'borderWidth', 'outline', 'boxShadow', 'textDecoration', 'transform', 'opacity', 'cursor']) {
    if (rest[key] !== hovered[key]) changed.push(key);
  }
  if (rest.svg && hovered.svg) {
    for (const key of ['fill', 'stroke', 'strokeWidth', 'strokeDashoffset', 'transform', 'opacity']) {
      if (rest.svg[key] !== hovered.svg[key]) changed.push(`svg.${key}`);
    }
  }
  return changed;
}

/**
 * Probe hover states across every button, link, and button-like control on the page.
 *
 * @param {(method: string, params?: object) => Promise<any>} send CDP send function
 * @param {object} [opts]
 * @param {(ctx: { hoverOrder: number, index: number, clip: object, label: string, transition: string, phase: 'rest' | 'hover' }) => Promise<string | void>} [opts.onCapture]
 * @param {number} [opts.minHoverWaitMs=110]
 * @param {number} [opts.maxWaitMs=350]
 * @param {number} [opts.clipPad=24]
 */
export async function probeWholePageHovers(send, opts = {}) {
  const {
    onCapture = null,
    minHoverWaitMs = 110,
    maxWaitMs = 350,
    clipPad = 24,
  } = opts;

  // Start cleanly at top of page with pointer off-viewport
  await evalInPage(send, 'window.scrollTo({ top: 0, left: 0, behavior: "instant" })');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -1, y: -1 });
  await sleep(150);

  await evalInPage(send, HELPER_SCRIPT);

  const discovered = await evalInPage(send, `(() => {
    const u = window.__tasteHoverUtil;
    const els = [...document.querySelectorAll(${JSON.stringify(CANDIDATE_SELECTOR)})];
    window.__tasteHoverEls = els;
    window.__tasteHoverHiddenRef = null;
    const viewport = { w: window.innerWidth, h: window.innerHeight };
    const candidates = els.map((el, index) => {
      const r = el.getBoundingClientRect();
      const skip = u.checkStaticSkip(el);
      return {
        index,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || null,
        type: el.getAttribute('type') || null,
        selector: u.compactSelector(el),
        text: u.labelOf(el),
        href: el.getAttribute('href') ? el.getAttribute('href').slice(0, 200) : null,
        aboveFold: r.width >= 1 && r.height >= 1 && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
        docY: Math.round(r.top + window.scrollY),
        rect: u.rectSummary(r),
        staticSkip: skip,
      };
    });
    return { url: location.href, viewport, candidates };
  })()`);

  const hovered = [];
  const skipped = [];
  let prevHovered = false;
  let prevTransitionMs = 0;

  try {
    for (const c of discovered.candidates) {
      if (c.staticSkip) {
        skipped.push({
          index: c.index,
          tag: c.tag,
          role: c.role,
          selector: c.selector,
          text: c.text,
          rect: c.rect,
          reason: c.staticSkip.reason,
          detail: c.staticSkip.detail,
        });
        continue;
      }

      // Scroll target cleanly into view if needed (skip scroll for already-in-view or fixed elements)
      const prep = await evalInPage(send, `(() => {
        const u = window.__tasteHoverUtil;
        const el = window.__tasteHoverEls[${c.index}];
        if (!el) return { skip: { reason: 'detached', detail: 'missing reference' } };
        const skip = u.checkStaticSkip(el);
        if (skip) return { skip };
        const r = el.getBoundingClientRect();
        const fixed = u.isInFixedContainer(el);
        let didScroll = false;
        if (!fixed && (r.top < 80 || r.bottom > window.innerHeight - 40 || r.left < 0 || r.right > window.innerWidth)) {
          const prevY = window.scrollY;
          const prevX = window.scrollX;
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          didScroll = window.scrollY !== prevY || window.scrollX !== prevX;
        }
        return { didScroll, fixed };
      })()`);

      if (prep.skip) {
        skipped.push({
          index: c.index,
          tag: c.tag,
          role: c.role,
          selector: c.selector,
          text: c.text,
          rect: c.rect,
          reason: prep.skip.reason,
          detail: prep.skip.detail,
        });
        continue;
      }

      // Clear any previous hover state before reading rest styles & checking occlusion
      if (prevHovered) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -1, y: -1 });
        await sleep(Math.min(200, Math.max(prep.didScroll ? 80 : 50, prevTransitionMs + 30)));
      } else if (prep.didScroll) {
        await sleep(80);
      }

      // Verify hittable point (with one recenter retry if a sticky header overlapped it)
      let probe = await evalInPage(send, `(() => {
        const u = window.__tasteHoverUtil;
        const el = window.__tasteHoverEls[${c.index}];
        if (!el || !el.isConnected) return { skip: { reason: 'detached', detail: 'element removed from DOM' } };
        const skip = u.checkStaticSkip(el);
        if (skip) return { skip };
        const hit = u.findHittablePoint(el);
        if (hit.status !== 'hit') {
          const fixed = u.isInFixedContainer(el);
          const r = el.getBoundingClientRect();
          if (hit.status === 'occluded' && !fixed && (r.top < 160 || r.bottom > window.innerHeight - 120)) {
            const targetY = Math.max(0, Math.round(window.scrollY + r.top - window.innerHeight * 0.45));
            if (Math.abs(targetY - window.scrollY) > 10) {
              window.scrollTo({ top: targetY, left: window.scrollX, behavior: 'instant' });
              return { retry: true };
            }
          }
          return { skip: { reason: hit.status, detail: hit.detail || hit.status }, rect: u.rectSummary(r) };
        }
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        window.__tasteHoverHiddenRef = u.snapshotHiddenCandidates(el);
        return {
          hit,
          scrollY: Math.round(window.scrollY),
          scrollX: Math.round(window.scrollX),
          rect: u.rectSummary(r),
          docRect: { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height },
          transitionMs: u.maxTransitionMs(el),
          transition: u.transitionSummary(cs),
          rest: u.readStyles(el),
        };
      })()`);

      if (probe.retry) {
        await sleep(100);
        probe = await evalInPage(send, `(() => {
          const u = window.__tasteHoverUtil;
          const el = window.__tasteHoverEls[${c.index}];
          if (!el || !el.isConnected) return { skip: { reason: 'detached', detail: 'element removed from DOM' } };
          const skip = u.checkStaticSkip(el);
          if (skip) return { skip };
          const hit = u.findHittablePoint(el);
          const r = el.getBoundingClientRect();
          if (hit.status !== 'hit') {
            return { skip: { reason: hit.status, detail: hit.detail || hit.status }, rect: u.rectSummary(r) };
          }
          const cs = getComputedStyle(el);
          window.__tasteHoverHiddenRef = u.snapshotHiddenCandidates(el);
          return {
            hit,
            scrollY: Math.round(window.scrollY),
            scrollX: Math.round(window.scrollX),
            rect: u.rectSummary(r),
            docRect: { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height },
            transitionMs: u.maxTransitionMs(el),
            transition: u.transitionSummary(cs),
            rest: u.readStyles(el),
          };
        })()`);
      }

      if (probe.skip) {
        skipped.push({
          index: c.index,
          tag: c.tag,
          role: c.role,
          selector: c.selector,
          text: c.text,
          rect: probe.rect || c.rect,
          reason: probe.skip.reason,
          detail: probe.skip.detail,
        });
        prevHovered = false;
        prevTransitionMs = 0;
        continue;
      }

      const hoverOrder = hovered.length + 1;
      const clipLeft = Math.max(probe.scrollX, Math.round(probe.docRect.x - clipPad));
      const clipTop = Math.max(probe.scrollY, Math.round(probe.docRect.y - clipPad));
      const clipRight = Math.min(probe.scrollX + discovered.viewport.w, Math.round(probe.docRect.x + probe.docRect.w + clipPad));
      const clipBottom = Math.min(probe.scrollY + discovered.viewport.h, Math.round(probe.docRect.y + probe.docRect.h + clipPad));
      const clip = {
        x: Math.max(0, clipLeft),
        y: Math.max(0, clipTop),
        width: Math.max(1, clipRight - clipLeft),
        height: Math.max(1, clipBottom - clipTop),
      };

      let restScreenshot = null;
      if (onCapture) {
        restScreenshot = (await onCapture({
          hoverOrder,
          index: c.index,
          clip,
          label: c.text || c.selector,
          transition: probe.transition,
          phase: 'rest',
        })) || null;
      }

      // Hover ONLY via mouseMoved — never click, mousePressed, or submit
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: probe.hit.x,
        y: probe.hit.y,
      });
      const waitMs = Math.min(maxWaitMs, Math.max(minHoverWaitMs, probe.transitionMs + 50));
      await sleep(waitMs);

      const after = await evalInPage(send, `(() => {
        const u = window.__tasteHoverUtil;
        const el = window.__tasteHoverEls[${c.index}];
        if (!el || !el.isConnected) return { detached: true };
        const hoveredStyles = u.readStyles(el);
        const revealed = [];
        for (const node of window.__tasteHoverHiddenRef || []) {
          if (!node.isConnected) continue;
          const cs = getComputedStyle(node);
          const r = node.getBoundingClientRect();
          const nowVisible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) >= 0.05 && r.width >= 1 && r.height >= 1;
          if (nowVisible) {
            revealed.push({
              selector: u.compactSelector(node),
              tag: node.tagName.toLowerCase(),
              text: u.labelOf(node),
              rect: u.rectSummary(r),
            });
          }
        }
        return { hovered: hoveredStyles, revealed };
      })()`);

      let hoverScreenshot = null;
      if (onCapture && !after.detached) {
        hoverScreenshot = (await onCapture({
          hoverOrder,
          index: c.index,
          clip,
          label: c.text || c.selector,
          transition: probe.transition,
          phase: 'hover',
        })) || null;
      }

      prevHovered = true;
      prevTransitionMs = probe.transitionMs;

      if (after.detached) {
        skipped.push({
          index: c.index,
          tag: c.tag,
          role: c.role,
          selector: c.selector,
          text: c.text,
          rect: probe.rect,
          reason: 'detached',
          detail: 'removed from DOM during hover',
        });
        continue;
      }

      const changedProps = computeChangedProps(probe.rest, after.hovered);
      const entry = {
        index: c.index,
        tag: c.tag,
        role: c.role,
        selector: c.selector,
        text: c.text,
        href: c.href,
        aboveFold: c.aboveFold,
        scrollY: probe.scrollY,
        rect: probe.rect,
        hitPoint: { x: probe.hit.x, y: probe.hit.y },
        transition: probe.transition,
        rest: probe.rest,
        hovered: after.hovered,
        changedProps,
        changed: changedProps.length > 0 || after.revealed.length > 0,
        revealed: after.revealed,
      };
      if (restScreenshot) entry.restScreenshot = restScreenshot;
      if (hoverScreenshot) entry.hoverScreenshot = hoverScreenshot;
      hovered.push(entry);
    }
  } finally {
    try {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -1, y: -1 });
      await evalInPage(send, 'window.scrollTo({ top: 0, left: 0, behavior: "instant" }); delete window.__tasteHoverEls; delete window.__tasteHoverHiddenRef; delete window.__tasteHoverUtil;');
    } catch {}
  }

  const skippedByReason = {};
  for (const s of skipped) {
    skippedByReason[s.reason] = (skippedByReason[s.reason] || 0) + 1;
  }

  return {
    url: discovered.url,
    viewport: discovered.viewport,
    summary: {
      found: discovered.candidates.length,
      hovered: hovered.length,
      skipped: skipped.length,
      changedCount: hovered.filter((h) => h.changed).length,
      revealedCount: hovered.filter((h) => h.revealed.length > 0).length,
      skippedByReason,
    },
    hovered,
    skipped,
  };
}
