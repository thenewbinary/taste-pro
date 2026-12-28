# Taste Pro (`/taste-pro`)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

AI coding agents excel at summarizing UI design. But asking them to recreate layouts and animations pixel-by-pixel, scroll-by-scroll can be hit or miss. With one pass using Chrome CDP, give AI coding agents accurate design, animation and layout information about any website with
`/taste-pro`
to recreate websites as faithfully as possible instead of just “close enough”.

## Side by Side

![The original site next to the same page built four ways: extract-taste, with rea-video, with page measurements, and /taste-pro](docs/side-by-side.webp)

Column one is the original site. The other four columns are the same page, built four ways by GPT-6.3 Astra.

Third column is extract-taste + rea-video. Fourth is extract-taste + page measurements, but no video. /taste-pro uses both rea-video and page measurements.

The rea-video and /taste-pro versions got info on this site in their briefs. The other two versions got none.

Each of these four designs uses two26’s images, fonts and text; the design is by two26.

## How It Works

`/taste-pro` fuses three complementary signals in **one Chrome CDP capture pass**:
1. **Static Computed Tokens** — exact palette shares, webfonts, type scale, hover states, desktop & mobile slices
2. **Full Scroll-Video Decomposition (`/rea-video --vlm`)** — 30 fps human-speed scroll recording → VLM shot timeline, rhythm, visual beats, non-DOM video/3D/canvas motion
3. **Live DOM & Scroll Telemetry** — 23+ `scrollY` checkpoints, exact section geometry, sticky/fixed pin windows, CSS/SVG `transform`/`opacity`/`stroke-dashoffset` curves, and detected runtime engines (`GSAP`, `ScrollTrigger`, `Lenis`, `Swiper`, `Webflow`)

- The styles on the page tell the agent what colors and font sizes to use, but do not describe any motion.
- The scroll recording captures the movement and timing of elements, like videos and canvas animations on the page, but not the precise positions of items.
- The page measurements provide precise position and scroll information. But they can’t see movement in a video or canvas animation.

## Install

```bash
# 1. Install the /taste-pro skill
npx skills add thenewbinary/taste-pro

# 2. Install the required rea-video CLI (https://github.com/JuneYaooo/rea-video)
pip install "rea-video[ocr] @ git+https://github.com/JuneYaooo/rea-video"
# (or with pipx on Homebrew / externally-managed Python:)
# pipx install "rea-video[ocr] @ git+https://github.com/JuneYaooo/rea-video"
```

Or clone directly into your agent skills directory (`~/.agents/skills/taste-pro`).

## Quickstart

Make sure you have Node 18+ installed as well as Chrome or Chromium and ffmpeg

Install rea-video and make sure that the VLM is enabled. The environment variables REA_VLM_BASE_URL, REA_VLM_MODEL and REA_VLM_API_KEY (or OPENAI_API_KEY) must be set

```bash
# 1. Single-session hybrid capture (static + 30fps scroll.mp4 + 23-checkpoint DOM telemetry)
node scripts/capture-hybrid.mjs "https://example.com" "./extract-out"

# 2. Full VLM video decomposition + 1s tiles
rea-video decompose "./extract-out/inputs/video/scroll.mp4" \
  --out "./extract-out/inputs/video/rea-video" --lang en --vlm

# 3. Build Hybrid Taste Canvas & implementation following SKILL.md

# 4. Stitch <480 KB visual diff contact sheet after live Chrome capture
python3 scripts/stitch-sheet.py \
  --orig "./extract-out/inputs/static" \
  --build "./extract-out/qa/captures" \
  --out "./extract-out/qa/compare-sheet.jpg"
```

## Directory Layout

- `SKILL.md` — Agent skill instructions (Antigravity, Codex, Claude Code)
- `references/hybrid-authority.md` — Conflict-resolution contract (DOM owns numbers; video owns visuals/pacing) & Fit `>= 26%` zero-overlap canvas rule
- `canvas/` — Pan/zoom interactive canvas runtime (`canvas.js`) + starter template (`index.html`)
- `scripts/capture-hybrid.mjs` — Unified Chrome CDP capture (static + 30 fps scroll video + DOM telemetry)
- `scripts/measure.mjs` — Computed-style, palette-share, slice, and hover-state collector
- `scripts/stitch-sheet.py` — `<480 KB` side-by-side visual comparison contact-sheet builder

## Credits & License

The source code of this project is available under the MIT License, see LICENSE for more information.

- `canvas/canvas.js`, `canvas/index.html`, and `scripts/measure.mjs` are adapted from `extract-taste` in [ibelick/skills](https://github.com/ibelick/skills) (MIT License).
- Stage 2 video shot decomposition uses [JuneYaooo/rea-video](https://github.com/JuneYaooo/rea-video).
