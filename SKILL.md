---
name: taste-pro
description: 'Hybrid visual + behavioral design-system extraction for websites: fuses live Chrome computed styles, whole-page hover probing, full VLM bidirectional scroll-video decomposition (/rea-video --vlm), and bidirectional live DOM/scroll telemetry into one interactive Taste Canvas and high-fidelity implementation. Use when extracting a website design system with full scroll choreography, animations, pins, directional header behavior, and hover mechanics, or when building faithful clones or adapted interfaces from a live URL.'
---

# Taste Pro (`/taste-pro`)

**Static taste + human-scroll video choreography + live DOM scroll math — captured in one pass, fused without conflict.**

Standard static extraction captures colors and typography, but misses how a site *moves* (scroll pins, SVG path draws, header morphs, video/3D beats). Video-only extraction captures pacing and visual composition, but drifts on pixel geometry and exact CSS/SVG hover endpoints. Live DOM telemetry alone captures exact pixel math, but misses non-DOM motion (video/WebGL/canvas/3D) and visual composition mistakes (like swapped media or missing `fill="none"`).

**`/taste-pro` runs all three together** with a strict authority rule.

```
<out>/
├── inputs/
│   ├── static/         # digest.json, digest.md, hover-states.json, desktop-1..N.png, phone-1..2.png, hover-*-{rest,hover}.png
│   ├── video/          # scroll.mp4 (30fps bidirectional scroll: down + back up) + rea-video/ (VLM timeline, rhythm, moments, 1s tiles)
│   └── telemetry/      # sections-map.json, dom-flow.json, dom-flow-summary.json, hover-telemetry.json, hover-summary.json, keyframes/sec-01..08.png
├── taste/<slug>/
│   ├── index.html      # :root tokens + rules + 13-14 compact pieces incl. Hybrid Flow scrubber
│   ├── canvas.js       # copied from <skill>/canvas/canvas.js, never edited
│   └── source.png      # 1440x800 first-screen capture
└── build/<slug>/       # optional 1:1 or adapted implementation built from the canvas + hybrid inputs
```

Prerequisites: Node 18+, Chromium/Chrome (local visible window via CDP — never headless for QA), `ffmpeg`, and [`rea-video`](https://github.com/JuneYaooo/rea-video) (`pip install "rea-video[ocr] @ git+https://github.com/JuneYaooo/rea-video"`, with VLM enabled via `REA_VLM_BASE_URL` + `REA_VLM_MODEL` + `REA_VLM_API_KEY` / `OPENAI_API_KEY`).

---

## Stage 1 — Single-Session Hybrid Capture

Run the unified capture script to collect static tokens and whole-page hover screenshots, record a smooth 30 fps bidirectional scroll (`scroll.mp4`: top to bottom, brief hold, then back up to top) with matched down/up DOM telemetry checkpoints, and run a clean post-scroll whole-page hover probe in **one Chrome CDP pass**:

```bash
node <skill-dir>/scripts/capture-hybrid.mjs "<url>" "<out-dir>" \
  --viewport 1440x800 \
  --checkpoints 23 \
  --scroll-seconds 32
```

This produces:
- `inputs/static/` (via `scripts/measure.mjs`):
  - `digest.json` & `digest.md` (computed typography, palette/ink shares, fills, borders, radii, shadows, transitions, animations, keyframes, and `:root` variables)
  - `desktop-1..N.png` (up to 8 viewport slices of 900px) and `phone-1..2.png` (390×844 mobile slices)
  - `hover-states.json` (`{ url, viewport, hoverSummary, hoverShots }`) plus `hover-<n>-rest.png` / `hover-<n>-hover.png` pairs for every hovered visible button, link, and button-like control across the whole page (scrolling into view without clicking or submitting), with explicit `hoverSummary` counts (`found`, `hovered`, `skipped`, `changedCount`, `revealedCount`, `skippedByReason`) and per-item `skippedItems` reasons (`hidden`, `zero-size`, `pointer-events-none`, `clipped`, `offscreen`, `occluded`, `detached`)
- `inputs/video/scroll.mp4`: 30 fps smooth bidirectional scroll capture from `y = 0` down to `maxScroll` and back up to `y = 0`
- `inputs/telemetry/`:
  - `sections-map.json` (top-level `header`, `main > section`, `main > div`, `body > section`, and `footer` blocks `>= 40px` tall with `y`, `height`, `background`, `position`, and `role`)
  - `dom-flow.json` & `dom-flow-summary.json` (detected libraries: `GSAP`, `ScrollTrigger`, `Lenis`, `Swiper`, `Webflow`; bidirectional checkpoints tagged with `direction: "down" | "up"`; `headerTimeline` with `y`, `h`, `pos`, `bg`, `radius`, `opacity`, `height`, `transform`, `visibility`, `visible`, and `rect`; structured `headerComparison` summarizing `down` vs `up` hide/reappear behavior and per-`scrollY` `height`/`transform`/`opacity`/`visibility`/`rect` diffs; `hoverSummary`; and `stickyOrFixedElements` min/max `scrollRange`)
  - `hover-telemetry.json` & `hover-summary.json` (run cleanly **after** scroll recording stops so it never disturbs `scroll.mp4`; `hover-telemetry.json` stays a backwards-compatible top-level array of hovered controls with rest -> hovered CSS/SVG styles and hover-revealed descendant/sibling/ARIA-referenced elements with no arbitrary count cap, while `hover-summary.json` reports explicit `found`, `hovered`, `skipped`, `changedCount`, `revealedCount`, `skippedByReason`, and per-item `skippedItems` reasons — never clicking or submitting)
  - `keyframes/sec-01.png` .. `sec-08.png` (captured during the scroll-down pass)

> **Always emulate `prefers-reduced-motion: no-preference`** during capture so OS accessibility settings never suppress site animations.

---

## Stage 2 — Full Video Decomposition (`/rea-video --vlm`)

Run full VLM shot decomposition (never `--no-vlm`) on `inputs/video/scroll.mp4`, generate 1-second contact tile sheets, visually inspect every tile sheet, and merge your observations:

```bash
rea-video decompose "<out-dir>/inputs/video/scroll.mp4" \
  --out "<out-dir>/inputs/video/rea-video" \
  --lang en --vlm

# Generate 1-second frame tiles for direct visual review
ffmpeg -i "<out-dir>/inputs/video/scroll.mp4" -vf "fps=1,scale=480:-1,tile=3x2" \
  "<out-dir>/inputs/video/rea-video/tiles-1s_%d.jpg"
```

1. Inspect `tiles-1s_*.jpg` and `storyboard.jpg` directly. Note every visual beat DOM cannot see: video/WebGL/3D scenes, split-wipes, scanning beams, sticker/emblem offsets relative to display type, media left/right placement, and perceived scroll rhythm.
2. Write `review_answers.json` and merge via `rea-video apply-review --by visual-review --lang en`.
3. Key outputs consumed downstream: `VIDEO.md`, `video/timeline.md`, `video/rhythm.md`, `video/moments.md`, `video/packaging.md`, and `video/shots/*.md`.

---

## Stage 3 — Hybrid Synthesis (Conflict-Resolution Authority Rule)

See `references/hybrid-authority.md` for full details. Never let video estimates override exact DOM measurements, and never let DOM numbers override visual composition:

| Dimension | Authoritative Source | Why |
| :--- | :--- | :--- |
| Section heights, `y` coords, gutters, columns | **DOM Telemetry (`sections-map.json`)** | Exact to `±1 px`; prevents cumulative drift |
| Typography (`font-family`, weight, px, leading, tracking) | **Static Digest (`digest.json`)** | Exact computed font metrics |
| Sticky / fixed pin `scrollY` windows & down-vs-up header behavior | **DOM Telemetry (`dom-flow-summary.json`)** | Exact `scrollY` pin ranges and `headerComparison` diffs (`hide-on-down-show-on-up`, height/transform/opacity/visibility/rect) |
| Whole-page hover CSS/SVG endpoints & revealed menus | **Hover Telemetry (`hover-states.json`, `hover-telemetry.json`, `hover-summary.json`)** | Covers every visible control across the page with rest/hover styles, revealed elements, and explicit `found`/`hovered`/`skipped` counts |
| Video/WebGL/Canvas/3D playback & light/beam effects | **Full `/rea-video` (`timeline.md` + `tiles-1s`)** | DOM only sees `<video>`/`<canvas>` bounding boxes |
| Visual composition, media L/R order, sticker & emblem placement | **Full `/rea-video` + Original Slices** | Prevents swapped galleries, colliding labels, or solid SVG fills |
| Pacing, curve shape, and section handoff feel | **Full `/rea-video` (`rhythm.md` + `moments.md`)** | Captures human-perceived cadence across scroll |

### Interactive Hybrid Taste Canvas (`taste/<slug>/index.html`)
1. Copy `<skill-dir>/canvas/canvas.js` untouched alongside `source.png`.
2. Include `<link rel="icon" href="data:,">` and real/matched webfonts.
3. **Zero-Overlap Canvas Contract (Mandatory):**
   - Set `<template id="source" data-w="720" data-h="440">` with `img { display: block; width: 100%; aspect-ratio: 1440 / 800; object-fit: contain; }` so `Source` never crops or overlaps `Type scale`.
   - Keep each canvas to **13–14 compact pieces** with disciplined heights so `canvas.js` Fit zoom stays **`>= 26%`** (`128 * 0.26 = 33.3 px > 30 px` toolbar height -> guaranteed **0 frame-to-toolbar overlaps**).
4. Required pieces:
   - `Source` (`720x440`), `Palette` (area shares), `Fonts`, `Type scale` (every distinct role: display, section, h3, body, menu/nav, label, fine print).
   - `Signature` (up to `960w`, full visual craft).
   - **`Hybrid Flow · Video Timeline × DOM Telemetry`** (`960w`): single scrubbable timeline coupling the `0–34s` `rea-video` shot beats directly to the measured `scrollY` section map, pin ranges, and detected engines (`GSAP`, `Lenis`, `Swiper`).
   - Interactive `Nav` & `Button` state specimens matching exact measured hover endpoints.
   - `2–3` focused `Motion` pieces fusing video visual beats with exact DOM transform/opacity/stroke math.
   - `1` `Application` piece carrying the taste onto a new screen/component.
5. **Never copy proprietary third-party assets or commercial fonts into shipped products** unless building an explicit local-only benchmark/audit clone; otherwise use clean open-license font swaps (documented in `Swaps:`) and original/licensed media.

### Building From the Hybrid Canvas
- Lift `:root` tokens, typography scale, exact `sections-map.json` desktop geometry, `dom-flow-summary.json` scroll math, `hover-telemetry.json` micro-interactions, and `rea-video` visual beats into clean, zero-dependency HTML/CSS/JS (or the target framework).
- Verify static health before browser QA: 0 broken asset paths, balanced HTML tags, `node --check` passes on every inline `<script>`, 0 unintended external URLs.

---

## Stage 4 — Live Chrome Audit & Visual Contact-Sheet Verification

Never stop at static checks or DOM metrics alone — verify the live rendered build in visible Chrome (`1440×800`, DPR 1, `prefers-reduced-motion: no-preference`):

1. Check `0` console errors, `0` uncaught exceptions, `0` HTTP `>= 400` responses, all declared font faces loaded, and `0` canvas pairwise intersections across `(frame, toolbar, label)` at Fit.
2. Exercise real pointer hovers, clicks (accordions, FAQs, tabs), sticky pins, and scroll-linked SVG/transform updates via CDP mouse & scroll events.
3. Capture `0%`, `25%`, `50%`, `75%`, `100%` scroll PNGs and stitch a `<480 KB` side-by-side contact sheet (`Original | Build`):
   ```bash
   python3 <skill-dir>/scripts/stitch-sheet.py \
     --orig "<out-dir>/inputs/static" \
     --build "<out-dir>/qa/captures" \
     --out "<out-dir>/qa/compare-sheet.jpg"
   ```
4. **Visually inspect `compare-sheet.jpg` directly** to catch any SVG fill leaks, swapped media, contrast errors, or text collisions.
5. If any measured or visual defect is found, run **one targeted fix pass** and re-verify in live Chrome.
