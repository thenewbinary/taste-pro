# Hybrid Authority & Zero-Overlap Contract

## 1. Conflict-Resolution Rules (Video vs. DOM Telemetry)

When `/rea-video --vlm` observations and live DOM telemetry describe the same section, apply this strict separation of authority:

1. **Numbers belong to DOM Telemetry (`inputs/static/digest.json`, `inputs/telemetry/*.json`):**
   - Exact section `y` offsets, heights, grid columns, and container widths (`±1 px`).
   - Exact computed typography (`font-family`, `font-weight`, `font-size`, `line-height`, `letter-spacing`).
   - Exact sticky/fixed pin `scrollY` start and end windows, bidirectional `down` vs `up` header timeline, and structured `headerComparison` diffs (hide-on-scroll-down / reappear-on-scroll-up, `height`, `transform`, `opacity`, `visibility`, `rect`).
   - Exact whole-page rest-vs-hovered CSS & SVG endpoints (`color`, `bg`, `border`, `boxShadow`, `transform`, `opacity`, `stroke`, `stroke-width`, `stroke-dashoffset`), hover-revealed descendant/sibling/ARIA-referenced elements, and explicit `found`/`hovered`/`skipped` counts with per-item `skippedItems` reasons (`inputs/static/hover-states.json`, `inputs/telemetry/hover-telemetry.json` array, `inputs/telemetry/hover-summary.json`, and `hoverSummary` in `dom-flow*.json`).
   - Exact detected runtime engines (`GSAP`, `ScrollTrigger`, `Lenis`, `Swiper`, `Webflow`).

2. **Visual composition & non-DOM motion belong to `/rea-video --vlm` (`inputs/video/rea-video/`):**
   - Non-DOM media playback: `<video>` cuts/split-wipes, `<canvas>` / WebGL / 3D rotations, light cones, beams, shader transitions.
   - Left-to-right / top-to-bottom visual placement of paired media blocks (prevents mirrored or swapped photo columns).
   - Artistic overlay geometry: tilted stickers over display letters, inline emblems placed *between* heading words so serpentine paths never cross text, callout speech bubbles, and text separation around focal art (e.g., CTA above a 3D centerpiece).
   - Perceived motion cadence and easing feel across scroll checkpoints.

3. **Failure modes prevented by combining both:**
   - Pure video (`Arm B`) guesses dimensions and misses SVG/CSS micro-interaction endpoints (`0.001→0` dashoffsets, `scale(10)` fills).
   - Pure DOM (`Arm C`) misses visual glitches invisible to numeric predicates (missing `fill="none"` turning an SVG path into a solid black blob, swapped left/right gallery images, colliding overlay labels, missing floating video/chat pills).
   - Hybrid (`Arm D`) eliminates both failure classes on the first build pass.

---

## 2. Zero-Overlap Canvas Contract (`canvas.js`)

`canvas.js` packs pieces in rows with a fixed `128`-unit vertical gap, while each piece toolbar (`.tc-bar`) remains a constant `30 CSS px` tall regardless of zoom level.

- If a canvas contains too many tall pieces, `Fit` zoom drops below `24%`, shrinking the scaled row gap (`128 × 0.22 = 28.16 px`) below the `30 px` toolbar height — causing systematic `1–3 px` frame-to-toolbar collisions.
- **Hard Rules to guarantee `0` overlaps across every pair:**
  1. Set explicit `data-h="440"` on `<template id="source" data-w="720" data-h="440">` and `img { display: block; width: 100%; aspect-ratio: 1440 / 800; object-fit: contain; }`.
  2. Cap total pieces to **13–14 compact pieces** with disciplined heights so `Fit` zoom stays **`>= 26%`** (`128 × 0.26 = 33.28 px > 30 px`).
  3. Always verify all pairwise `(frame, toolbar, label)` rectangles at `Fit` in live Chrome (`0` positive-area intersections).

---

## 3. Live Verification Checklist (Before Marking Done)

- [ ] `0` console errors, `0` uncaught exceptions, `0` HTTP `>= 400` responses (including `<link rel="icon" href="data:,">`).
- [ ] All declared `@font-face` rules resolve and load cleanly.
- [ ] `0` pairwise piece overlaps on the Taste Canvas at `Fit`.
- [ ] Emulated `prefers-reduced-motion: no-preference` during QA; bidirectional scroll (`down` and `up` header/pin behavior) and whole-page pointer hovers (with explicit `found = hovered + skipped` accounting and zero unintended clicks/submits) exercised via real CDP input events.
- [ ] `<480 KB` side-by-side contact sheet (`Original | Build` at `0/25/50/75/100%`) directly visually inspected.
