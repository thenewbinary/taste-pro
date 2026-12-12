# Taste Pro (`/taste-pro`)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A hybrid design-system & scroll-choreography extraction skill for AI coding agents (Antigravity, Codex, Claude Code).

`/taste-pro` fuses three complementary signals in **one Chrome CDP capture pass**:
1. **Static Computed Tokens** — exact palette shares, webfonts, type scale, hover states, desktop & mobile slices
2. **Full Scroll-Video Decomposition (`/rea-video --vlm`)** — 30 fps human-speed scroll recording → VLM shot timeline, rhythm, visual beats, non-DOM video/3D/canvas motion
3. **Live DOM & Scroll Telemetry** — 23+ `scrollY` checkpoints, exact section geometry, sticky/fixed pin windows, CSS/SVG `transform`/`opacity`/`stroke-dashoffset` curves, and detected runtime engines (`GSAP`, `ScrollTrigger`, `Lenis`, `Swiper`, `Webflow`)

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

## Benchmark Results (First-Shot Accuracy, Zero Repair Passes)

Tested across three animation-heavy production sites (**Odyssée**, **two26.studio**, **Cyera**) on an identical 59-check live Chrome rubric (32 geometry ±2 px checks, 9 exact typography checks, 18 live pointer/scroll interaction checks):

| Extraction Method | Model | Odyssée | two26 | Cyera | Geometry | Typography | Interaction | Canvas Overlaps | Total (First-Shot) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Baseline `/extract-taste` (Arm A) | Opus 5.5 | 5/18 | 5/22 | 4/19 | 1/32 | 5/9 | 8/18 | 0 | 14/59 (`23.7%`) |
| + Full `/rea-video --vlm` (Arm B) | Opus 5.5 | 8/18 | 6/22 | 4/19 | 2/32 | 3/9 | 13/18 | 0 | 18/59 (`30.5%`) |
| + DOM Scroll Telemetry (Arm C) | Opus 5.5 | 6/18 | 7/22 | 6/19 | 8/32 | 2/9 | 9/18 | 0 | 19/59 (`32.2%`) |
| Baseline `/extract-taste` (Arm A) | GPT-6.3-Astra | 6/18 | 5/22 | 6/19 | 1/32 | 5/9 | 11/18 | 0 | 17/59 (`28.8%`) |
| + Full `/rea-video --vlm` (Arm B) | GPT-6.3-Astra | 7/18 | 8/22 | 8/19 | 3/32 | 5/9 | 15/18 | 13 | 23/59 (`39.0%`) |
| + DOM Scroll Telemetry (Arm C) | GPT-6.3-Astra | 17/18 | 16/22 | 14/19 | 24/32 | 9/9 | 14/18 | 10 | 47/59 (`79.7%`) |
| **Hybrid `/taste-pro` (Arm D)** | **GPT-6.3-Astra** | **18/18** | **22/22** | **19/19** | **32/32** | **9/9** | **18/18** | **0** | **59/59 (`100.0%`)** |

## Quickstart

Prerequisites: Node 18+, Chrome/Chromium, `ffmpeg`, and `rea-video` (with VLM enabled via `REA_VLM_BASE_URL` + `REA_VLM_MODEL` + `REA_VLM_API_KEY` or `OPENAI_API_KEY`).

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

Licensed under the [MIT License](LICENSE).

- `canvas/canvas.js`, `canvas/index.html`, and `scripts/measure.mjs` are adapted from `extract-taste` in [ibelick/skills](https://github.com/ibelick/skills) (MIT License).
- Stage 2 video shot decomposition uses [JuneYaooo/rea-video](https://github.com/JuneYaooo/rea-video).
