# Notes

Status: Reel, carousel, full-screen CLI profiles, the production loopback GUI, exact section-selector hardening, and optional studio contact endings have verified local artifacts. Website DNA/no-repeat records, further reliability work, and external phone/Instagram review remain pending.

## Empathy Studio — Vercel design studio

Target: `https://empathy-studio.vercel.app/`

- Title: `Empathy Studio — Emotion-Led Design`.
- Mobile inspection at 360×640: document height 5874 px, 9 detected section/footer stops, 2 canvases, fixed navigation/effects.
- Desktop inspection at 1440×900: document height 5357 px.
- Fonts reported loaded: Cormorant Garamond, BrittanySignature, Geist Mono, and Great Vibes (plus fallback faces).
- Initial inspection found 2 showcase images not loaded and failed requests for `ambient.mp3`; console resource errors were also reported. Recheck these during scripted scrolling rather than ignoring them.
- The opening includes an intro/preloader sequence. In the tested lifecycle it reached `display: none` after roughly 10 seconds. The final engine installs the clock before navigation, lets this intro finish in real time, and only then pauses the clock. Capturing while the loader is visible is rejected.
- Generated CSS class names are not stable selectors. Production scripts should use configured section selectors or explicit capture attributes where possible. The supplied example uses stable text-based selectors.
- The canonical Empathy Platform site is a different website and should not be mixed into this target's notes.

## Capture and export observations

- Best framing for this target: 360×640 CSS viewport with deviceScaleFactor 3, producing 1080×1920 screenshots. Mobile emulation now also uses a mobile user agent.
- Native Playwright video must use a recording size matched to the CSS viewport. Requesting 1080×1920 while recording a 360×640 DSF3 page produced gray padding around the actual content.
- Corrected native video is 360×640 VP9 at 25 fps. It is useful for preview, but not for deterministic full-resolution final output.
- The virtual-clock spike produced a valid 20-second, 30 fps, 1080×1920 H.264/yuv420p MP4 with verified BT.709 tags. It took about 7 minutes to capture 600 frames, so performance optimization remains necessary.
- The final controller advances virtual time before applying each frame's scroll position and then waits for a native paint before screenshot capture.
- FFmpeg's ordinary color options did not set all H.264 tags. Use the verified `h264_metadata` bitstream filter described in `DECISIONS.md` and validate with ffprobe.
- Automated dark-frame detection flagged a dark transition in the virtual reel, but visual inspection showed content. Keep automated checks and human visual review separate.
- A full 13.1-second target capture passed technical validation at `projects/empathy-studio/exports/final/empathy-studio.vercel.app-reel.mp4`. A final short smoke capture at `out/final-smoke/` passed after the review fixes. The latest verified Reel artifact is `out/verification-latest/export/` (run `d933b6cc-d048-49e1-8787-bd4a1b35d07d`); the earlier final export was preserved.
- The philosophy selector captures a 1080×3234 source image. A normalized focal `y` must interpolate over `in_h-out_h`; the old center-anchor expression clamped `y: 0.16` to the top and clipped the paragraph. The corrected carousel is `out/still-real/carousel-final-v4/` with four 1080×1350 JPEGs and a reviewed contact sheet.
- Full-page tiling produced an 1080×17622 PNG from 11 preserved viewport tiles (100 CSS px overlap). The package at `out/still-real/full-screen-final-v4/` also contains 10 slices with 120 output-pixel overlap. Reconstructing from the preserved tiles matched the stitched page exactly; directory validation passed.
- A local failure-path run produced a `partial` report for a missing selector after one successful slide. The raw slide and error step were preserved, and a second run without `--overwrite` did not alter the report.
- Known target warnings are console resource 400 responses and an aborted `ambient.mp3` request. They remain visible in run statuses; technical validation is not Instagram or physical-phone approval.

Evidence: `out/spikes/inspection.json`, `out/spikes/framing/`, `out/spikes/capture-virtual/`, `out/spikes/capture-video/`, `out/spikes/animation/`, `out/still-real/carousel-final-v4/`, `out/still-real/full-screen-final-v4/`, `out/failure-test/`, and `projects/empathy-studio/exports/final/`.

## Production GUI observations

- Launch with `npm run gui` or `node dist/cli/main.js gui --port 4173 --open`. The service binds to `127.0.0.1` and serves the real client from `ui/app/`; no cloud service or AI is involved.
- Windows convenience: `nj-reels-gui.cmd` and the Desktop shortcut **nj-reels GUI** launch without Bash. They use `--port 0` so the server selects an available loopback port instead of conflicting with an existing GUI instance. The real launcher was verified with a local server, which was then stopped. Windows blocked programmatic **Pin to Start** with `E_ACCESSDENIED`; right-clicking the Desktop shortcut and choosing **Pin to Start** remains the manual step.
- The GUI reuses the existing capture engine and exports. It adds real project inspection/configuration, browser-backed previews, live progress/cancellation, output review, local export search, settings, tool detection, and diagnostic logs.
- New GUI projects default to a 10-second full-page timeline with three explicit 2-second `scrollBy` steps rather than a single 1-second wait. Applying the full-page template uses inspected document height for scroll distance. The setup timeline readout shows computed seconds/frame count and warns for scripts shorter than 3 seconds.
- Real target-site GUI runs passed: Reel run `5665619a-b149-43b3-adf4-0c4d7b27adcd` (1.000 s, 1080×1920, 30 fps, valid decode), carousel run `301d7c91-320a-4136-8546-9649bdeefb29` (1080×1350 JPEG), and full-screen run `208807af-f217-413f-bb7a-b4d5a25b0cca` (12 outputs, 1080×17622 page, 11 preserved tiles, 23/23 validation reports and 46/46 checks).
- `npm run test:gui` now provides an isolated repeatable browser integration test using a local HTTP site. It covers all three profiles, real preview, cancellation with partial-report preservation, missing-selector recovery, exports, settings, error visibility, and responsive layout.
- The full suite passed after integration: configuration, stills, failure paths, cancellation, prototype UI, production GUI, build, and typecheck. Target console 400s and the aborted `ambient.mp3` request remain known warnings, not warning-free approvals.
- GUI verification artifacts are under `projects/gui-verification/`, `projects/gui-carousel-verification/`, and `projects/gui-fullscreen-verification/`; screenshots and validation summaries are under `out/gui-*`.

## Studio contact ending observations

- `projects/empathy-studio/ending.json` holds the approved Empathy Studio identity details. The existing capture script includes the same optional ending configuration with `enabled: false`, so current unbranded workflows remain unchanged until explicitly enabled.
- The native component uses local editorial HTML/CSS at exact export dimensions. It does not screenshot a separate contact website or cover captured website content.
- `npm run test:studio-ending` passed: a dedicated final 1080×1350 contact slide, a native 1080×1920 Reel end-card, a combined 1.7-second MP4 with valid decode, exact contact details, disabled branding, and output protection. A PSNR check confirmed that the appended video segment contains the generated end-card.
- The production GUI test enables the ending through the actual controls and successfully exports both a contact-slide carousel and an end-card Reel. Carousel and Reel switches can be disabled independently; full-screen raw captures are not branded.

## Selector hardening observations

- The old inspector emitted the same `section` selector for multiple elements, and capture used `.first()`. New inspections verify a unique selector for every emitted section and store a fingerprint for stale-target detection.
- The regression fixture covers ID-less sections and divs, nested sections, repeated classes, header/footer elements, exact captured heights, CLI fingerprint restoration, and missing/changed/duplicate targets. `npm run test:selectors` passes all 10 exact section captures and all error-path checks.
- The production GUI test now selects the second ID-less, repeated-class section, applies a Single section template, verifies the same selector in the saved script and preview, and exports the selected carousel slide.
- A fresh real Empathy Studio inspection produced nine meaningful section/footer targets with unique selectors. Decorative cursor/curtain divs and layout wrappers were excluded; one shadow-DOM candidate was skipped with a diagnostic. All nine selectors resolved exactly once in a fresh real browser page; the existing Empathy CLI text selectors also remained unique.
- Existing inspection files may predate fingerprints. The GUI marks these as legacy, disables section choices, and requires Refresh inspection before section-specific capture. Refresh rebases matching saved fingerprints after the new inspection is shown.

## Next-session checklist

1. Stage 3: implement persistent local Website DNA and no-repeat records with override warnings.
2. Stage 4: investigate target HTTP 400/audio warnings, classify failures accurately, and add safe reliability checks.
3. Perform Instagram upload and physical-phone color/safe-zone review when a device and account are available; do not claim the external S4 review is complete without them.
4. Continue human review of framing, typography clipping, motion, and full-page slice boundaries. Automated checks cannot establish aesthetic quality.
5. A native desktop shell remains optional; the current GUI is deliberately a loopback local client.

The folder is a Git repository. Stage 1 selector hardening is pushed separately; Stage 2 contact-ending work is maintained as an independent commit, and later stages remain pending.
