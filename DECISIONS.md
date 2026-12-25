# Decisions

Status: Stage 1 spikes, the Stage 2 Reel engine, and Stage 3 carousel/full-screen exports are complete and verified on the target site. The standalone UI prototype and production loopback GUI are implemented and browser-tested. Exact selector hardening and optional studio contact endings are complete; Website DNA/no-repeat records, further reliability work, and external Instagram/phone review remain pending.

## Target and repository audit

- First production target: `https://empathy-studio.vercel.app/` (confirmed by the user).
- `https://www.empathystudios.com/` is a different Empathy Platform website, not an alias of the Vercel design studio. It is not the first spike target.
- The repository initially contained only `project.md` and `nj-reels-vibe-coder-addendum.md`; there was no implementation and no Git repository.
- Available runtime: Node.js v24.14.1, npm 11.16.0, Playwright 1.66.1, Chromium 161.0.8219.4, and system FFmpeg/ffprobe.

## S2 — Vertical framing

Tested on the Vercel design studio at the hero, philosophy, and showcase sections:

- Mobile emulation: 360×640 CSS viewport, deviceScaleFactor 3 → 1080×1920 screenshots.
- Desktop tall viewport: 1080×1920 CSS viewport.
- Desktop source crop: 1440×900 CSS viewport, deviceScaleFactor 2 → center 9:16 crop scaled to 1080×1920.

**Decision:** use mobile emulation for this target. It preserves readable editorial text and the intended focal subjects. The desktop-tall layout makes text too small, and the center desktop crop clips content in the philosophy and showcase sections.

Evidence: `out/spikes/framing/framing.json` and `out/spikes/framing/contact-sheet.png`.

## S1 — Capture method

### Results

- Real-time screenshot capture produced 600 frames in 480.657 seconds: effective 1.25 fps, average 801 ms/frame, median 758 ms, p95 1057 ms, maximum 2843 ms. The 20-second scroll completed long before capture, producing a mostly static encoded reel. This method is not viable for real-time 30 fps capture at full resolution.
- The initial native Playwright recording used a 1080×1920 recording size with a 360×640 mobile viewport at DSF3. It produced 25 fps VP9, but the actual page content occupied only the 360×640 top-left region and the remainder was gray. This configuration is not acceptable.
- Corrected native recording at 360×640 produced the full page content, but remains 25 fps VP9 with loading/intro material included. Upscaling it to 1080×1920 is suitable only as a preview, not as the deterministic final capture path.
- The virtual-clock spike produced 600 distinct, correctly scrolled frames in 421.214 seconds: effective 1.42 fps, average 629 ms/frame, median 605 ms, p95 778 ms, maximum 1159 ms. Fake time advanced by approximately the intended 20 seconds.
- The virtual source had 568 unique source-frame hashes out of 600. Its encoded output is 20.000 seconds, 1080×1920, H.264/yuv420p, 30 fps, with BT.709 range, matrix, transfer, and primaries tags verified by ffprobe. Full decode validation passed.
- FFmpeg color flags alone left H.264 transfer and primaries tags `unknown`. An explicit `h264_metadata` bitstream filter (`colour_primaries=1`, `transfer_characteristics=1`, `matrix_coefficients=1`, limited range) fixed and verified the tags. The container flags and bitstream filter are intentionally retained together because the measured output requires both paths.

### Decision

- Use `VirtualClockSource` for deterministic, full-resolution final capture.
- Allow native Playwright video only as a preview path with the recording size matched to the CSS viewport.
- Reject real-time screenshot capture for the final 30 fps path.
- Capture is slower than real time; optimize it later without sacrificing deterministic timing or output fidelity.
- Install the clock before navigation, let the intro loader finish in real time, then pause the clock. Do not advance fake time during the loader wait.

Evidence: `out/spikes/capture-screenshots/result.json`, `out/spikes/capture-virtual/result.json`, `out/spikes/capture-virtual/reel.mp4`, and `out/spikes/capture-video/`.

## S3/S4 status

- S3 local capture check passed by visual review of the 44.53-second walkthrough and `out/spikes/animation/video-contact-sheet.jpg`: all nine section/footer stops and their transitions are present in the captured video. Identical before/after holds for zero-based sections 1, 3, 4, 5, 6, and 8 are treated as declared static holds, not missing animation. Future scripts should declare those holds explicitly.
- S4 local checks passed for the virtual export: decode, dimensions, frame rate, duration, pixel format, and all BT.709 tags were verified. Valid cover and safe-zone previews were generated from `out/spikes/capture-virtual/reel.mp4`.
- The automated dark-transition warning was reviewed and contained visible content. `out/spikes/export/quality-report.json` is `completed_with_warnings` because Instagram upload and physical-phone color/safe-zone review have not been performed.

## Stage 2 — Capture engine and CLI

- Added typed capture-script contracts, validation, stable error codes, browser lifecycle management, website inspection, `VirtualClockSource`, a timed `CaptureController`, FFmpeg encoding, ffprobe validation, manifests, contact sheets, and the `inspect`/`capture`/`validate` CLI commands.
- The final engine installs the clock before navigation, waits for the loader in real time, advances virtual time before applying each frame's scroll position, uses the configured touch viewport for tap versus click, and times out font readiness.
- A full 13.1-second Empathy Studio Reel was produced at `projects/empathy-studio/exports/final/empathy-studio.vercel.app-reel.mp4`. ffprobe and decode validation passed for 1080×1920, H.264/yuv420p, 30 fps, 13.100 seconds, and all BT.709 tags. The contact sheet was visually reviewed and shows the complete section sequence.
- A final short smoke capture at `out/final-smoke/` also passed. Its status is `completed_with_warnings` because the target reports known console resource errors and an aborted `ambient.mp3` request.
- Missing selectors fail with `missing_selector` and the step ID. Validation rejects an output that does not match the requested profile. Configuration and pre-abort cancellation tests pass with `npm test`.
- Successful Reel runs clean temporary frames after validation; failed runs preserve diagnostics. Still full-page runs additionally preserve original tiles in the output package. Run statuses distinguish `completed`, `completed_with_warnings`, `failed`, and `partial`.
- Cover output is taken directly from the captured frame in the requested JPEG/PNG format and resolved relative to the capture script. Mobile emulation includes a mobile user agent.

## Stage 3 — still-image exports and reliability

- Carousel and full-screen profiles reuse `CaptureController.runStill` and the same JSON steps; no separate browser engine was introduced.
- Carousel output defaults to 1080×1350 JPEG. Normalized focal coordinates now interpolate over the available crop range (`(in_h-out_h)*y`, and equivalently for x). The previous expression subtracted half the output height, which clamped a nonzero y focal setting to the top of very tall selectors and clipped the philosophy paragraph.
- A synthetic tall-image regression test compares the focal export with an independently calculated crop and requires PSNR `inf`. The real carousel is at `out/still-real/carousel-final-v4/`; all four slides passed format, dimension, and decode validation, and the philosophy paragraph was visually reviewed.
- Full-page capture uses a fresh independent browser context, an explicit `fullPage.settleMs`, overlapping viewport tiles, and lossless FFmpeg stitching. It must be the final scripted step because its lazy-loading pass advances virtual time. Direct browser `fullPage` screenshots distorted viewport-relative hero layout, and same-context fresh pages inherited the paused clock.
- The real full-screen package is at `out/still-real/full-screen-final-v4/`: four source-proportion section stills, an 1080×17622 full-page PNG, 11 preserved original tiles under `full-page/tiles/`, and 10 slices with recorded coordinates/overlap. Directory validation passed, and reconstructing from the preserved tiles matched `full-page.png` exactly (PSNR `inf`).
- Capture exceptions now write `capture-report.json` with `failed` or `partial` status, stable error code/step, and preserved diagnostic paths. The local failure test proves a completed raw slide survives a later missing-selector failure and that existing outputs are protected. Failed validation preserves partial files; mixed PNG/JPEG directory validation is covered by synthetic tests.
- Known target warnings remain non-blocking but visible: console resource 400 responses and an aborted `ambient.mp3` request. These runs are `completed_with_warnings`, not warning-free approvals.

## Stage 4 — standalone UI prototype

- The editorial prototype is implemented at `ui/demo/index.html` and is explicitly labelled as demo-only; it is not a production capture backend.
- `scripts/test-ui.mjs` passed in Chromium at 1440×900, 1024×768, and 700×900. It exercised navigation, invalid/valid URL handling, capture setup, safe-zone toggling, demo run/cancel, export search, settings, and horizontal-overflow checks. Screenshots are in `out/ui-test/`.
- The production GUI is implemented separately under `ui/app/`; the prototype remains unchanged as the approved visual reference and does not claim to be a capture backend.

## Stage 5 — production desktop GUI

- Added a loopback-only Node HTTP service and a static production client under `ui/app/`. The client preserves the demo's editorial layout without introducing React, Electron, Tauri, a cloud backend, accounts, AI, or publishing.
- Reused the existing inspection, capture, FFmpeg, still-export, and validation services. Reel orchestration was extracted into `src/cli/reel.ts`; still orchestration now supports reusable run IDs, progress callbacks, external cancellation, and GUI logging without replacing the capture engine.
- Local projects use `capture.json` as the reproducible source of truth, with `project.json` metadata and `inspection.json` reports. GUI runs receive unique output directories; previews use real browser screenshots plus the existing crop exporter and wait for the source intro loader to hide.
- The GUI provides real inspection, editable capture configuration, Reel/carousel/full-screen actions, live progress and cancellation, output previews, quality reports, local export management, persistent settings, tool detection, diagnostic logs, and visible recovery errors.
- New GUI projects default to a 10-second full-page timeline with explicit `scrollBy` steps, so the default produces motion instead of a static `main`-target clip. The setup panel displays computed duration and frame count and warns when a script is shorter than 3 seconds, preventing an accidental one-second default capture.
- `npm run test:gui` starts an isolated local site and GUI server and exercises real inspection/configuration/preview, all three capture profiles, cancellation, failure recovery, exports, settings, error visibility, and responsive layout. The complete existing suite, build, and typecheck also pass.
- Real target-site GUI verification passed for a short Reel (`5665619a-b149-43b3-adf4-0c4d7b27adcd`), a carousel (`301d7c91-320a-4136-8546-9649bdeefb29`), and a full-screen package (`208807af-f217-413f-bb7a-b4d5a25b0cca`, 12 outputs, 11 preserved tiles, 23/23 validation reports and 46/46 checks). Known target warnings remain visible; Instagram and physical-phone review are still external.

## Stage 2 — optional studio contact ending

- Added an opt-in `studioEnding` capture-script setting with independent `carousel` and `reel` switches and a configurable Reel hold (default 1.5 seconds). Branding remains disabled when the setting is absent or `enabled` is false.
- Added the reusable `projects/empathy-studio/ending.json` identity profile with the approved name, website, email, and phone numbers. Profile paths resolve locally relative to the capture script; no identity is imposed on other projects.
- The ending is a native editorial HTML/CSS export component rendered locally at exact output dimensions. It does not load a contact website, overlay captured frames, or alter full-screen raw captures.
- Carousel exports append a dedicated `studio-contact` 1080×1350 slide to outputs and the contact sheet, and record both the native PNG source and final JPEG in the manifest.
- Reel exports encode the original capture to a temporary base file, append a separate timed end-card segment, and validate the combined duration, codec, dimensions, frame rate, color metadata, and decode. The native end-card PNG has its own image validation.
- GUI setup controls expose enable/disable, identity profile, hold duration, and independent carousel/Reel switches. Results link to the native end-card and show its validation.
- `npm run test:studio-ending` verifies exact contact details, a final contact slide, an appended Reel segment with a PSNR content check, combined validation, disabled branding, and output protection. The GUI integration test also exports both ending types through the actual controls.

## Selector hardening — exact section targets

- Inspection prefers explicit capture attributes, stable IDs, and semantic tags, then verifies a structural CSS path for elements without stable attributes. Every emitted selector must resolve to exactly the inspected element; duplicate tag/class fallbacks are no longer emitted.
- Likely content divs, nested sections, repeated classes, and header/footer elements are covered. Non-explicit decorative/layout div wrappers and shadow-DOM candidates are skipped with diagnostics rather than making the whole inspection fail.
- Each inspected section includes a fingerprint. GUI-saved scripts retain `sectionTargets`, and CLI loading restores matching fingerprints from a sibling `inspection.json` without requiring a schema change for older scripts.
- Scroll, interaction, visibility, still, and preview resolution now require exactly one target. Missing, ambiguous, and changed targets produce clear `missing_selector`, `ambiguous_selector`, and `stale_selector` errors; no target path silently uses `.first()`.
- Legacy inspections with duplicate selectors or no fingerprints are marked for refresh in the GUI and have section choices disabled until re-inspected. An explicit refresh rebases matching saved fingerprints; changed or removed selectors still require review.
- `npm run test:selectors` passes 10 exact section captures plus missing, changed, duplicate, and preview-stale checks. A fresh real Empathy Studio inspection produced nine unique section/footer selectors, all resolving uniquely in a fresh browser page.

## Remaining work

- Stage 3: add local Website DNA and no-repeat records with editable override warnings.
- Stage 4: classify target warnings separately from capture failures and add safe reliability checks.
- Perform Instagram upload and physical-phone color/safe-zone review when a device and account are available; do not claim the external S4 review is complete without them.
- Continue human review of framing, typography clipping, motion, and slice boundaries; automated image/video checks cannot establish aesthetic quality.
- A native desktop shell remains a separate optional phase; the current production workspace is intentionally a loopback local web client.
