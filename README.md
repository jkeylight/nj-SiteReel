# nj-reels

A local website-to-social capture and production tool for design-led websites. It uses a real Chromium browser to preserve a site's typography, imagery, layout, interactions, and motion. It is not a video editor, template builder, cloud renderer, or social publisher.

## Prerequisites

- Node.js 20 or newer
- FFmpeg and ffprobe on `PATH`
- Playwright Chromium

## Setup

```bash
npm install
npx playwright install chromium
npm run build
```

## Commands

```bash
# Inspect a website and write inspection.json
node dist/cli/main.js inspect --url https://empathy-studio.vercel.app/ --out ./projects/empathy-studio/inspection.json

# Capture a Reel from a JSON script
node dist/cli/main.js capture --script ./projects/empathy-studio/capture.json --profile instagram-reel --out ./projects/empathy-studio/exports/final/

# Capture ordered 4:5 carousel stills and a contact sheet
node dist/cli/main.js capture --script ./projects/empathy-studio/capture.json --profile instagram-carousel --out ./projects/empathy-studio/exports/carousel/

# Capture source-proportion stills and full-page slices
node dist/cli/main.js capture --script ./projects/empathy-studio/capture.json --profile full-screen --out ./projects/empathy-studio/exports/full-screen/

# Validate an existing MP4
node dist/cli/main.js validate --input ./projects/empathy-studio/exports/final/empathy-studio.vercel.app-reel.mp4 --profile instagram-reel
```

Successful exports write a manifest, capture report, contact sheet, and validation results. Existing final exports are not overwritten unless `--overwrite` is explicitly supplied.

## Capture scripts

Scripts are JSON files with a URL, mobile viewport, frame rate, and an ordered list of steps. Every step needs a unique `id`. Supported steps include `wait`, `scrollTo`, `scrollBy`, `hover`, `click`, `tap`, and `waitForSelector`.

For the Empathy Studio target, use a 360×640 CSS viewport with `deviceScaleFactor: 3` to produce 1080×1920 frames. Total duration is the sum of step durations; avoid a separate mismatched `duration` field. Prefer stable IDs, `data-reel`/`data-section` attributes, semantic selectors, or stable text over generated class names and positional selectors.

The current capture engine uses `VirtualClockSource`: it installs the clock before navigation, lets the intro loader finish in real time, then pauses and controls JavaScript time and exposed CSS animations. FFmpeg encodes H.264/yuv420p with verified BT.709 metadata. Relative cover paths are resolved from the capture script's directory.

Still profiles use the same script steps and browser controller. `stills.slides` entries reference a step with `atStep`; an optional `selector` captures that element instead of the viewport, and `focal` controls the carousel crop (`top`, `center`, `bottom`, `left`, `right`, or normalized `{ "x", "y" }` coordinates). Normalized focal coordinates interpolate across the available crop range, preserving the focal point’s relative position without clipping tall sections. `stills.fullPage` optionally captures the complete page and slices it using output-pixel `sliceHeight` and `overlap` values. `stills.hideSelectors` explicitly hides fixed elements during still capture and is recorded in the manifest. Full-page capture uses a fresh browser context, an explicit `fullPage.settleMs` intro wait, overlapping viewport tiles, and lossless stitching to avoid viewport-relative full-page screenshot distortion and frozen clock state. It must be the final scripted step so its lazy-loading pass cannot shift later timing. Original tiles are preserved under `full-page/tiles/` and recorded in the manifest. Carousel-only runs skip full-page capture. Carousel requires slides; full-screen accepts slides and/or a full-page capture. Raw stills remain PNG until the requested final JPEG/PNG export.

Capture exceptions write `capture-report.json` with `failed` or `partial` status, the stable error code and step, and preserved diagnostic paths. Validation failures retain partial output and write a failed manifest/report. Existing output directories and reports are protected unless `--overwrite` is explicitly supplied.

## UI prototype

Open `ui/demo/index.html` in a browser to try the standalone editorial workflow. It uses clearly labelled demo data and is not connected to the capture engine.

## Verification

```bash
npm run typecheck
npm test
npm run test:ui
npm run test:stills
npm run test:failures
npm run test:cancellation
```

The configuration tests do not require a browser. The UI browser check uses Playwright Chromium and writes labelled screenshots to `out/ui-test/`. The still test uses synthetic images and system FFmpeg/ffprobe. The failure test uses a local HTTP page and Chromium to verify partial diagnostics and output protection. Real capture verification is documented in `DECISIONS.md` and `NOTES.md`.

## Current stage

The capture-method and framing spikes are complete, and all three CLI output profiles have real target-site artifacts:

- Reel: `out/verification-latest/export/` — 13.100 seconds, 1080×1920, H.264/yuv420p, 30 fps, BT.709; decode validation passed. Status is `completed_with_warnings` for known target console/resource warnings.
- Carousel: `out/still-real/carousel-final-v4/` — four independently viewable 1080×1350 JPEG slides and a contact sheet. The nonzero focal-crop regression test passes with an exact pixel match.
- Full-screen: `out/still-real/full-screen-final-v4/` — four source-proportion section stills, an 1080×17622 stitched page, 11 preserved source tiles, and 10 slices. Directory validation passed, and reconstructing from the preserved tiles matches the stitched page exactly (PSNR `inf`).

The standalone UI prototype is implemented and browser-tested; production GUI integration remains pending. Instagram upload and physical-phone color/safe-zone review remain external verification steps and are not claimed as complete. Automated validation does not replace human framing, motion, or phone review.
