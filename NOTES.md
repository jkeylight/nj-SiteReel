# Notes

Status: Reel, carousel, and full-screen CLI profiles have verified local target-site artifacts. Production GUI integration and external phone/Instagram review remain pending.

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

## Next-session checklist

1. Integrate the production GUI with the existing inspection, capture, export, and validation services. The standalone prototype at `ui/demo/index.html` is not a capture backend.
2. Perform Instagram upload and physical-phone color/safe-zone review when a device and account are available; do not claim the external S4 review is complete without them.
3. Continue human review of framing, typography clipping, motion, and full-page slice boundaries. Automated checks cannot establish aesthetic quality.
4. If pursuing the remaining production-reliability phase, add bounded retries, disk checks, and site-change warnings without weakening the verified capture behavior.

The folder is not a Git repository, so these changes are saved on disk but have not been committed.
