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

# Start the local production GUI (loopback only)
npm run gui
# Or, after npm run build:
node dist/cli/main.js gui --port 4173 --open
```

Successful exports write a manifest, capture report, contact sheet, and validation results. Existing final exports are not overwritten unless `--overwrite` is explicitly supplied.

## Capture scripts

Scripts are JSON files with a URL, mobile viewport, frame rate, and an ordered list of steps. Every step needs a unique `id`. Supported steps include `wait`, `scrollTo`, `scrollBy`, `hover`, `click`, `tap`, and `waitForSelector`.

For the Empathy Studio target, use a 360×640 CSS viewport with `deviceScaleFactor: 3` to produce 1080×1920 frames. Total duration is the sum of step durations; avoid a separate mismatched `duration` field. New GUI projects default to a 10-second full-page timeline (1 second settle, three explicit 2-second `scrollBy` steps, 3 seconds hold). Applying the full-page template uses the inspected document height to choose the scroll distance. The setup panel shows the computed duration and frame count and warns when a script is shorter than 3 seconds. Prefer stable IDs, `data-reel`/`data-section` attributes, and semantic selectors over generated class names.

Inspection now gives every discovered section a verified unique selector and a target fingerprint. Explicit capture attributes and IDs are preferred, followed by semantic tags and a verified structural-path fallback for elements without stable attributes. Likely content divs are supported, while decorative/layout wrappers are excluded and shadow-DOM candidates are skipped with diagnostics. GUI-saved scripts retain `sectionTargets`; CLI loading also restores fingerprints from a matching sibling `inspection.json`.

Section targets must resolve to exactly one element. Missing, ambiguous, or changed targets produce `missing_selector`, `ambiguous_selector`, or `stale_selector` errors instead of selecting the first match. Re-inspect legacy inspection reports before choosing sections in the GUI. An explicit refresh rebases matching saved fingerprints so the new inspection can be reviewed and used.

The current capture engine uses `VirtualClockSource`: it installs the clock before navigation, lets the intro loader finish in real time, then pauses and controls JavaScript time and exposed CSS animations. FFmpeg encodes H.264/yuv420p with verified BT.709 metadata. Relative cover paths are resolved from the capture script's directory.

Still profiles use the same script steps and browser controller. `stills.slides` entries reference a step with `atStep`; an optional `selector` captures that element instead of the viewport, and `focal` controls the carousel crop (`top`, `center`, `bottom`, `left`, `right`, or normalized `{ "x", "y" }` coordinates). Normalized focal coordinates interpolate across the available crop range, preserving the focal point’s relative position without clipping tall sections. `stills.fullPage` optionally captures the complete page and slices it using output-pixel `sliceHeight` and `overlap` values. `stills.hideSelectors` explicitly hides fixed elements during still capture and is recorded in the manifest. Full-page capture uses a fresh browser context, an explicit `fullPage.settleMs` intro wait, overlapping viewport tiles, and lossless stitching to avoid viewport-relative full-page screenshot distortion and frozen clock state. It must be the final scripted step so its lazy-loading pass cannot shift later timing. Original tiles are preserved under `full-page/tiles/` and recorded in the manifest. Carousel-only runs skip full-page capture. Carousel requires slides; full-screen accepts slides and/or a full-page capture. Raw stills remain PNG until the requested final JPEG/PNG export.

Capture exceptions write `capture-report.json` with `failed` or `partial` status, the stable error code and step, and preserved diagnostic paths. Validation failures retain partial output and write a failed manifest/report. Existing output directories and reports are protected unless `--overwrite` is explicitly supplied.

### Optional studio contact ending

Branding is opt-in and disabled by default. A project can reference a local identity profile from its capture script:

```json
"studioEnding": {
  "enabled": true,
  "profile": "./ending.json",
  "carousel": true,
  "reel": true,
  "durationSeconds": 1.5
}
```

The profile path is relative to `capture.json`. `projects/empathy-studio/ending.json` contains the approved Empathy Studio name, website, email, and two phone numbers; set `enabled` to `false` or omit `studioEnding` to leave a project unbranded. `carousel` and `reel` independently control the final 4:5 contact slide and the closing 9:16 end-card. The default Reel hold is 1.5 seconds and is configurable.

The ending is an application-owned editorial HTML/CSS component rendered locally at exact export dimensions, not a screenshot of a contact website. Carousel exports append a dedicated `studio-contact` slide to the manifest and contact sheet. Reel exports append a separate timed end-card segment without overlaying or editing captured website frames. Full-screen raw captures remain unaltered. Native PNG/JPEG assets, final video duration, decode, dimensions, and manifests are validated locally.

## Desktop GUI

Run the local production workspace with `npm run gui`, or start the built server with `node dist/cli/main.js gui --port 4173 --open`. The server binds only to `127.0.0.1`; open the printed local URL in a browser. The offline [HTML usage tutorial](ui/app/tutorial.html) is also linked from the app and is available at `/tutorial.html`.

### Windows double-click shortcut

On the current PC, double-click **nj-reels GUI** on the Desktop to launch the app without Bash. The shortcut starts the installed Node.js executable with `dist/cli/main.js gui --port 0 --open` from the project directory. The included `nj-reels-gui.cmd` is a fallback launcher with Node.js checks and a build fallback. Port `0` makes the server select an available loopback port, avoiding conflicts with an existing GUI instance.

To pin the shortcut, right-click **nj-reels GUI** on the Desktop and choose **Pin to Start**. Windows may require this manual step; a Start Menu program entry alone is not a pinned tile.

The GUI connects the real inspection, capture, export, and validation services. It supports editable JSON configuration, real framing previews, Reel/carousel/full-screen runs, live progress and cancellation, manifests and quality reports, local export search, persistent settings, and diagnostic logs. Projects use `capture.json` as the reproducible source of truth, with optional `project.json` and `inspection.json` metadata. Runs are separated by project, profile, and run ID. Settings are stored in `out/gui/settings.json`.

The application is local-first: no cloud backend, accounts, AI, analytics, or social publishing. `ui/demo/index.html` remains the approved standalone editorial prototype and visual reference; it is not the production backend.

## Verification

```bash
npm run typecheck
npm test
npm run test:ui
npm run test:stills
npm run test:failures
npm run test:cancellation
npm run test:gui
npm run test:selectors
npm run test:studio-ending
```

The configuration tests do not require a browser. The UI browser check uses Playwright Chromium and writes labelled screenshots to `out/ui-test/`. The still test uses synthetic images and system FFmpeg/ffprobe. The failure test uses a local HTTP page and Chromium to verify partial diagnostics and output protection. The selector suite covers ID-less sections and divs, nested sections, repeated classes, header/footer targets, exact section captures, CLI fingerprint restoration, and missing/changed/ambiguous targets. The GUI integration test starts an isolated local site and GUI server, then exercises real inspection, section selection, configuration, preview, all three capture profiles, optional studio endings, cancellation, failure recovery, exports, settings, error visibility, and responsive layout. The studio-ending test verifies native contact assets, the appended Reel segment, combined duration and decode validation, disabled branding, and output protection. Real target-site capture verification is documented in `DECISIONS.md` and `NOTES.md`.

## Current stage

The capture-method and framing spikes are complete, and all three CLI output profiles have real target-site artifacts:

- Reel: `out/verification-latest/export/` — 13.100 seconds, 1080×1920, H.264/yuv420p, 30 fps, BT.709; decode validation passed. Status is `completed_with_warnings` for known target console/resource warnings.
- Carousel: `out/still-real/carousel-final-v4/` — four independently viewable 1080×1350 JPEG slides and a contact sheet. The nonzero focal-crop regression test passes with an exact pixel match.
- Full-screen: `out/still-real/full-screen-final-v4/` — four source-proportion section stills, an 1080×17622 stitched page, 11 preserved source tiles, and 10 slices. Directory validation passed, and reconstructing from the preserved tiles matches the stitched page exactly (PSNR `inf`).

The production GUI is integrated and browser-tested. Real target-site GUI verification also passed:

- Reel: project `gui-verification`, run `5665619a-b149-43b3-adf4-0c4d7b27adcd` — a short 1.000-second, 1080×1920, 30 fps H.264/yuv420p export with valid decode and in-app video preview.
- Carousel: project `gui-carousel-verification`, run `301d7c91-320a-4136-8546-9649bdeefb29` — a valid 1080×1350 JPEG and successful directory validation.
- Full-screen: project `gui-fullscreen-verification`, run `208807af-f217-413f-bb7a-b4d5a25b0cca` — 12 manifest outputs, an 1080×17622 stitched page, 11 preserved tiles, and 23/23 validation reports passed (46/46 checks).

Stage 2 optional contact endings are implemented and verified: a test carousel exports a dedicated 1080×1350 `studio-contact` JPEG, and a short Reel exports a native 1080×1920 end-card with a combined 1.7-second duration and valid decode. The appended frame matches the generated component in the PSNR regression check. GUI controls can enable or disable branding independently for carousel and Reel outputs.

Stage 1 selector hardening is complete: the selector regression suite passes 10 exact section captures and stale/missing/ambiguous-target checks, and a fresh Empathy Studio inspection produced nine unique section/footer selectors.

The GUI runs retain `completed_with_warnings` for the known target console 400 responses and aborted `ambient.mp3` request. Instagram upload and physical-phone color/safe-zone review remain external verification steps and are not claimed as complete. Automated validation does not replace human framing, motion, or phone review.
