project.md — nj-SiteReel
Working name. nj-reels . This is a side project, deliberately much smaller than Reel Studio. It turns a stylized, high-end website into a cinematic, Instagram-ready vertical video. It is a capture-and-encode tool, not a video editor.

1. What this is
A tool that takes a live website URL (starting with https://empathy-studio.vercel.app/) and produces a 9:16 vertical MP4 suitable for Instagram Reels — preserving the site's own typography, motion, and cinematic feel.

The value is in capturing the site's existing visual language (FTV / editorial / high-end web design) and framing it for vertical social video, not in re-creating that language in an editor.

2. Non-goals (read this first)
This project is not:

A video editor. No timeline, no multi-track, no clip trimming UI, no undo/redo stack.

A template system or template builder.

A compositor or shader pipeline. The browser renders the site; we capture pixels.

A general web-to-video converter. Optimized for a specific class of sites: scroll-driven, animation-heavy, editorial portfolio / fashion / studio sites.

A long-form or YouTube tool. Vertical short-form only (Reels first; TikTok/Shorts later if at all).

A cloud service. Runs locally; no accounts, no upload, no server.

If a feature does not directly help "URL → good vertical MP4 for Instagram", it is out of scope for v1.

3. Target output spec
Property	Value
Aspect ratio	9:16
Resolution	1080 × 1920
Frame rate	30 fps default, 60 fps optional
Container / codec	MP4, H.264, yuv420
p
Color	Converted and tagged BT.709 so the grade doesn't shift on upload
Duration	Typically 10–30 s (Reels sweet spot), configurable
Safe zones	Keep critical text/logos clear of ~250 px top and ~400 px bottom (verify on a real phone before shipping)
Cover	Optional exported poster image (JPEG/PNG)
Audio	Optional single royalty-free track; muted by default
These values are the contract. Everything else is implementation detail.

4. Core workflow (v1)
User provides a URL and a capture script (see §6).

Tool launches a headless Chromium via Playwright with a 1080×1920 (or mobile-emulated) viewport.

Tool waits for the page to be "settled" (fonts loaded, critical assets loaded, no pending network).

Tool executes the scripted sequence: scroll positions, pauses, hovers, clicks, waits — so the site's animations play as intended.

Tool captures a deterministic frame sequence at the target fps.

Frames are piped to FFmpeg → encoded MP4 with BT.709 tags.

Optional: extract a cover frame, add an overlay (logo/text), attach audio.

Output is validated with ffprobe and reported honestly (dimensions, duration, fps, playable).

5. Tech stack (lean)
Layer	Choice	Why
Language	TypeScript (Node)	One language for capture + tooling
Browser automation	Playwright (Chromium)	Reliable headless control, device emulation, font/asset waits
Encoding	FFmpeg (system binary)	Standard; H.264 + BT.709 tags; ffprobe for validation
Frame capture	Playwright screenshots at fixed intervals or Playwright's native video recording, re-encoded	Decide by spike (§9)
CLI	Simple Node script with args	No GUI needed for v1
GUI (later)	Tauri 2 wrapper	Only if the CLI proves valuable
Config	JSON capture scripts	Reproducible, versionable
Deliberately not using: React, Zustand, WebGL2 compositor, Tauri (v1), any video-editing libraries.

6. Capture script format (the heart of the tool)
A capture script is a small JSON file describing what the page should do while recording.

jsonc
{
  "url": "https://empathy-studio.vercel.app/",
  "viewport": { "width": 1080, "height": 1920, "deviceScaleFactor": 1 },
  "fps": 30,
  "duration": 20,
  "steps": [
    { "wait": 1500, "reason": "let intro settle" },
    { "scrollTo": 0 },
    { "scrollTo": 1200, "duration": 3000, "easing": "easeInOut" },
    { "wait": 800 },
    { "hover": "[data-project='face-never-lies']" },
    { "click": "nav >> text=Work", "waitAfter": 1200 },
    { "scrollTo": 3200, "duration": 2500 }
  ],
  "overlay": { "logo": "./assets/logo.png", "position": "top-center" },
  "cover": { "atStep": 4, "output": "./out/cover.jpg" }
}
Design rules for scripts:

Explicit over implicit. Every scroll, hover, and wait is declared; no guessing the site's animation timing.

Deterministic. Same script + same site = same video (within rendering tolerance).

Reproducible. Scripts live in the repo, versioned.

Composable. Later: a small library of reusable step snippets (e.g. scrollFullPage, revealEachSection).

7. Architecture (deliberately small)
text
┌──────────────────────────────────────────────┐
│  CLI (Node)                                   │
│  parse args → load capture script             │
├──────────────────────────────────────────────┤
│  CaptureController                            │
│  Playwright launch → viewport → wait → run    │
│  steps → deterministic frame capture          │
├──────────────────────────────────────────────┤
│  FrameSource (interface)                      │
│  ├─ ScreenshotSource  (step + screenshot/fps) │
│  └─ VideoSource       (Playwright record +    │
│                        re-encode)             │
├──────────────────────────────────────────────┤
│  Encoder                                      │
│  frames/stdin → FFmpeg → MP4 (BT.709)         │
├──────────────────────────────────────────────┤
│  Validator                                    │
│  ffprobe: dims, fps, duration, codec, tags    │
│  + report + optional playback check           │
└──────────────────────────────────────────────┘
One critical interface: FrameSource. Two implementations, chosen by a spike (§9). Everything above and below stays the same.

No React. No state library. No renderer. No project model. The "project" is a JSON capture script + a source URL.

8. What makes this hard (the real risk list)
Honest list of the things that will actually take time:

Animation timing. Scroll-triggered animations, intersection observers, and WebGL/canvas effects fire on their own schedules. If your capture misses them, the video looks static or broken. Mitigation: explicit waits + verifying visible change per step, not blind sleep.

Font and asset settling. Web fonts loading late = text reflow mid-video. Mitigation: document.fonts.ready, wait for network idle, wait for images.

Frame pacing. Screenshot-per-frame via Playwright is slow (~30–100 ms/frame); a 20 s @ 30 fps video = 600 frames. Mitigation: evaluate Playwright's built-in video recording + re-encode, or capture at a lower rate and let FFmpeg interpolate/duplicate; measure before committing.

Vertical framing of a desktop-designed site. Most high-end sites are desktop-first. Options: (a) emulate a phone and rely on responsive design, (b) capture a tall viewport and crop/reframe, (c) both and pick per site. Needs a spike on the actual target URL.

Color shift on Instagram upload. Mitigation: encode H.264 
yuv420p
, tag BT.709, verify on a real phone.

FFmpeg missing. Mitigation: clear setup error; don't fail silently.

Lazy-loaded media. Scrolling triggers asset loads that appear in later frames. Mitigation: preload pass before capture, or capture only after all target sections have loaded.

These are the actual engineering. Everything else is plumbing.

9. Spikes (do these before committing to the build)
Small, time-boxed tests. Each is a day at most.

S1 — Capture method. On empathy-studio.vercel.app: compare Playwright screenshot-per-frame vs. Playwright native video recording + FFmpeg re-encode. Measure: visual fidelity, frame pacing, total time for a 20 s capture. Pick the winner for FrameSource.

S2 — Vertical framing. On the same URL: test (a) mobile emulation, (b) tall desktop viewport + crop. Pick the approach that looks better for editorial sites; document the decision in DECISIONS
.md
.

S3 — Animation reliability. Script a scroll through the whole site; verify every section actually animates in the captured video (not just the live page). Identify the wait strategy that works.

S4 — Export and upload. Encode a test reel, upload to Instagram (or a private test account), verify no color shift and safe zones hold on a real phone.

Do not build the CLI before S1 and S2 report. Otherwise you will build around the wrong capture model.

10. Phases
Phase 0 — Spikes (S1–S4 above). Outcome: chosen capture method, chosen vertical framing, validated export. Deliverable: a throwaway script that produces one good reel from one URL.

Phase 1 — CLI v1. npx sitereel --script ./scripts/empathy.json --out ./out/empathy.mp4. Does the full workflow in §4 for a single URL. Validator runs and reports. Output plays correctly on a phone.

Phase 2 — Script ergonomics. A small library of reusable step helpers (scroll-in-view, wait-for-selector, reveal-sections, hover-then-wait). A --inspect mode that dumps the page's scroll height, section boundaries, and animation targets to help author scripts.

Phase 3 — Polish. Cover frame extraction. Optional logo/text overlay. Optional audio track. Safe-zone guide overlay for preview. Preset scripts for the target site(s).

Phase 4 — Optional. A Tauri/Electron wrapper if the CLI proves daily-useful. Batch mode (multiple scripts, queue). A minimal "preview" mode that renders the capture to a local player before encoding.

11. Acceptance criteria (v1)
Not "code exists" — actually demonstrated:

□ Given a URL and a capture script, the tool produces an MP4 that plays correctly in a standard player and on Instagram.
□ Output is 1080×1920, H.264 yuv420p, BT.709 tagged (verified with ffprobe).
□ Duration and fps match the script (within 1 frame).
□ A real scroll-through of emp
athy-studio.vercel.app
 produces a video where every section's animation is visible — not just the live page.
□ Re-running the same script produces a visually equivalent video (deterministic enough to trust).
□ Missing FFmpeg produces a clear, actionable error.
□ A poster/cover frame can be extracted.
□ Safe zones verified on a real phone (critical text/logos not covered by Instagram UI).
12. Non-acceptance (guardrails)
The build is not considered successful if:

The video is a static screenshot with no site motion.

Fonts or images pop in mid-video.

Color is visibly off on Instagram vs. local playback.

A "working" export is claimed without actually playing the file.

The tool has grown into a video editor. (If feature creep starts, re-read §2.)

13. Open decisions
Decide during spikes, not before:

Screenshot-per-frame vs. native video recording — resolved by S1.

Mobile emulation vs. desktop crop — resolved by S2. May be per-site.

Scroll easing — CSS smooth scroll vs. scripted scrollTo with easing; measure which the site responds to.

Frame rate default — 30 vs. 60; 30 unless the site's motion clearly benefits.

Overlay scope — logo only? text? Keep minimal; the site is the star.

Audio — default muted; optional track per script.

14. Relationship to Reel Studio
This project is not a subset of, and does not depend on, Reel Studio. Different problem (capture vs. edit), different stack, different scope. A few transferable conventions are borrowed (output spec in §3, safe zones, validation with ffprobe), but no code, architecture, or process is shared.

If Reel Studio ever wants a "capture a site" feature, this tool could be a dependency — but that is not a current goal and not a design constraint.

15. Documentation discipline (lightweight)
Side project, so keep it light — but do keep it honest:

project.md (this file) — spec and scope. Update only on real scope/architecture change.

DECISIONS.md — one entry per spike outcome or non-obvious choice. Short.

NOTES.md — running notes per target site (what its animations do, what waits work, what breaks).

No 
SESSION_HANDOFF.md
, no TECHNICAL_DEBT.md, no phase gates. This is a side project.

16. Definition of done (v1.0)
A single command turns https://empathy-studio.vercel.app/ (or another editorial site) into a vertical MP4 that:

looks like the site, motion included,

is correctly framed for 9:16,

survives Instagram upload with no color shift,

and can be reproduced by anyone with the repo.


17. Addendum: proposed changes (these override earlier sections where they differ)

17.1 Fix the viewport
A 1080×1920 viewport at deviceScaleFactor 1 gives the page 1080 CSS px of width, so it will not get the phone layout. For mobile framing use 360×640 at deviceScaleFactor 3, which screenshots at 1080×1920. For the desktop-crop test in S2, set that viewport separately.

17.2 Control time, don't just record it
Screenshots take longer than one frame, so the site's animations run ahead of the capture. Add a third FrameSource to S1, VirtualClockSource: advance time by exactly 1/fps, then screenshot.
- JS timers and requestAnimationFrame: Playwright page.clock (install before page load).
- CSS animations and transitions: pause them and set currentTime through document.getAnimations().
- Video elements: set currentTime per frame and wait for "seeked".
- GSAP: test with lagSmoothing(0).
Native Playwright recording gives little control over fps and bitrate, so treat it as the preview option.

17.3 Scrolling and interaction
- Lenis can fight window.scrollTo. Drive the Lenis instance from the script, or expose it on window in a capture mode.
- Scroll to selectors such as [data-reel="work"], not pixel values that break on every redesign.
- Phones have no hover. In mobile mode use tap, and draw a touch dot only if the viewer needs to see it.

17.4 Script rules
- Total duration should be the sum of the steps. The sample says 20 s, but its timed steps add up to 9 s. Drop "duration" or make the validator fail on a mismatch.
- Every step gets an id, so "cover" and error messages don't depend on step numbers.
- A missing selector stops the run with a clear error. Never skip silently.

17.5 Color: convert, then tag
```
ffmpeg -framerate 30 -i frames/%05d.png \
  -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" \
  -c:v libx264 -crf 17 -preset slow \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
  -movflags +faststart out.mp4
```

17.6 Make it work as a reel
- The first 1–2 seconds are the hook. Frame 1 must never be blank or a half-loaded preloader.
- Hold the end card for about 1.5 s, or end near the opening frame so it loops.
- Keep the right edge clear too, where Instagram places its action buttons. Check on a phone.

17.7 Extra acceptance checks
- Two runs of one script match frame for frame, or above an agreed SSIM score. Seed Math.random if the site uses it.
- A contact sheet (one frame per second) is exported for a quick visual check.
- No run of frozen frames outside declared waits.




































That's the whole product. Everything else is future.
---

# 18. Production expansion: multiple website-to-social outputs

This section expands the output scope beyond a single 9:16 Reel. It does not change the core principle of the product: the website is rendered by a real browser, and the tool captures the website's own design, typography, imagery and motion. The tool is still not a video editor, template builder or general-purpose compositor.

The expanded product supports three primary capture outputs:

1. **Reel capture** — a cinematic 9:16 video sequence.
2. **Carousel stills** — a set of 4:5 high-resolution images selected from the website capture.
3. **Full-screen capture** — original-proportion screenshots and complete-page captures, including automatically sliced long pages.

Covers, end cards, contact sheets and quality reports are supporting production assets. They are not separate capture engines.

### 18.1 Output profiles

| Profile | Output | Default dimensions | Purpose |
|---|---|---:|---|
| Instagram Reel | MP4 | 1080 × 1920 | Cinematic vertical website showcase |
| Instagram Carousel | JPEG/PNG | 1080 × 1350 | Multi-slide editorial website showcase |
| Full-screen still | PNG | Source viewport / configured size | Faithful page or section screenshot |
| Full-page capture | PNG slices | Configurable width and slice height | Preserve a long website page without reducing it to an unreadable thumbnail |
| Cover | JPEG/PNG | 1080 × 1920 or 1080 × 1350 | Reel cover or carousel opening image |
| End card | PNG or video hold | Profile-specific | Studio credit, project credit or campaign close |
| Contact sheet | JPEG/PNG | Generated | Fast visual review of a capture |

The profile dimensions above are defaults. The capture script may override them, but every export must record its actual dimensions and format in the manifest.

### 18.2 Reel capture mode

The Reel profile retains the original §3 specification:

- 9:16 aspect ratio.
- 1080 × 1920 output by default.
- 30 fps by default; 60 fps only when justified by the motion and validated by the capture spike.
- MP4 / H.264 / yuv420p.
- BT.709 colour conversion and tags.
- Configurable duration, normally 10–30 seconds.
- Instagram safe-zone review on a real phone.

The capture should show meaningful website movement. A sequence of unrelated static screenshots is not an acceptable substitute for a cinematic walkthrough.

### 18.3 Carousel capture mode

Carousel mode creates a sequence of independent 4:5 still images. It is not a video converted into images.

Requirements:

- Default output: 1080 × 1350 pixels.
- Each slide is a full-resolution image file.
- A carousel can contain manually selected frames, section captures or configured page states.
- Slides must be ordered and numbered in the export manifest.
- The capture script can define a focal position and crop strategy per slide.
- Text, navigation and key visual details must not be unintentionally clipped.
- The system must not force every slide into the same composition if the source website requires different framing.
- Export both the individual slide files and a contact sheet showing the complete sequence.

A carousel should tell a visual story: introduction, selected website details, deeper experience and a closing credit where required. The tool may capture the source material and arrange the configured sequence, but it must not invent marketing copy or redesign the website.

### 18.4 Full-screen and full-page capture mode

Full-screen capture preserves the website's original proportions instead of forcing the page into a social aspect ratio.

Support:

- A screenshot of the current browser viewport.
- A screenshot of a selected website section.
- A full-page screenshot where the browser can capture it reliably.
- Long-page slicing when a single full-page image is too tall, too large or unsuitable for practical use.
- A configurable overlap between slices to avoid losing context at cut boundaries.
- Optional section labels and slice sequence numbers in the manifest, not burned into the source image by default.

Full-page slicing must preserve the original pixel content. Do not resize a long page merely to make it fit into one image. Do not add decorative frames, device mockups or presentation graphics to the raw capture.

If the browser cannot reliably capture a page in one operation because of sticky elements, lazy loading, fixed backgrounds or very long dimensions, use a controlled section-by-section capture strategy and record that method in the report.

### 18.5 Capture mode selection

The selected output profile determines the output dimensions and export process. It must not create a separate browser-control architecture for every format.

The same inspected page, browser session, selector map and capture steps should be reusable across Reel, Carousel and Full-screen profiles wherever technically appropriate.

---

# 19. Website preflight and inspection

Before a production capture, the tool should be able to inspect the target website and produce a useful structural report. This is an inspection aid, not an automatic website redesign or an attempt to reverse-engineer every part of the site's source code.

### 19.1 Preflight information

Collect, where available:

- Page title and final URL after redirects.
- Viewport dimensions and document dimensions.
- Total scroll height and horizontal overflow.
- Detected section elements and their approximate boundaries.
- IDs, classes and configured data attributes that can be used as stable selectors.
- Header, navigation, hero and footer candidates.
- Sticky and fixed-position elements.
- Image count, image loading status and failed image URLs.
- Video elements and their playback state.
- Canvas and WebGL elements, where detectable.
- Web font readiness and available font-face information.
- Reduced-motion and responsive behaviour where testable.
- Detected animation libraries or exposed animation controls, where detectable.
- Lazy-loaded elements that appear only after scrolling.
- Console errors, page errors and failed critical network requests.

Detection is advisory. The tool must not claim that a library or animation system is absent merely because it could not detect it.

### 19.2 Inspection output

The inspection command should produce:

- A readable terminal summary.
- A machine-readable `inspection.json`.
- A section map with section order and approximate scroll boundaries.
- A list of suggested stable selectors.
- Warnings for missing assets, horizontal overflow, loading failures and likely capture problems.

### 19.3 Selector preference

Prefer selectors in this order:

1. Explicit project-owned capture attributes such as `data-reel`, `data-capture` or `data-section`.
2. Stable IDs intended for navigation or section targeting.
3. Stable semantic selectors such as `main`, `header`, `footer` and labelled sections.
4. Carefully chosen CSS selectors.
5. Text-based selectors only when necessary and when the text is stable.

Avoid selectors based on generated class names, positional `nth-child` assumptions or fragile visual text. A selector failure must be reported clearly rather than silently skipped.

### 19.4 Preflight is not a guarantee

A successful inspection does not guarantee a successful capture. The production run must still verify fonts, images, video, animation and section visibility at the time each step is executed.

---

# 20. Framing and composition controls

The tool must not blindly crop a desktop website into a vertical rectangle. Framing is a first-class capture concern because the source composition may have been designed for a different aspect ratio.

### 20.1 Supported framing strategies

- **Responsive viewport:** render the website at a mobile viewport and capture its intended responsive layout.
- **Tall viewport:** render a wider layout in a taller browser viewport when this produces a better editorial composition.
- **Crop from source:** capture at a larger source size and crop to the target profile.
- **Section framing:** capture a specific section using configured bounds and focal position.
- **Manual focal point:** specify the important area to preserve in the final frame.

The selected strategy may differ by website and output profile. It must be recorded in the capture report.

### 20.2 Framing controls

Allow configuration of:

- Target aspect ratio and dimensions.
- Crop anchor: centre, top, bottom, left, right or explicit focal coordinates.
- Section-specific crop bounds.
- Optional safe-zone guides in preview only.
- Whether fixed navigation is included, hidden or captured separately.
- Whether the page is captured in responsive mode or source-layout mode.

The tool may identify likely focal content such as headings, images and faces as an inspection aid, but automatic focal detection must never silently override an explicit script setting.

### 20.3 Preview requirement

Before final export, provide a way to inspect representative frames or stills at their actual target dimensions. A preview must show the real crop, not a scaled approximation that hides clipping.

For automated or CLI use, export preview images and a contact sheet. A graphical preview interface is not required for v1.

---

# 21. Studio identity, credits and end cards

Studio identity is configurable production metadata. It must not be hard-coded into the capture engine or imposed on every website capture.

### 21.1 Reusable identity profile

A project may define a reusable identity profile containing:

- Studio or publisher name.
- Website URL.
- Contact email.
- Phone numbers or other approved contact details.
- Logo asset path.
- Optional brand colours and typography references.
- Credit wording and placement rules.

For the Empathy Studio profile, the approved details are:

- Empathy Studio
- www.empathystudios.com
- info@empathystudios.com
- +91 9833274306
- +91 9833274305

These values belong in a project or identity configuration file. They should not be duplicated manually across capture scripts.

### 21.2 Credit rules

A project can enable or disable studio credits independently for each output profile.

When enabled:

- The final carousel slide carries the configured studio credit.
- The Reel may include a closing credit frame or a restrained credit overlay.
- A full-screen raw website capture remains unaltered; credit material is exported separately unless explicitly requested.
- Credits must not cover important website content.
- Contact details must remain legible at the final export dimensions.
- The credit must use the configured identity assets and wording.

### 21.3 End-card behaviour

An end card may be:

- A still image appended to a video as a timed hold.
- A separately exported image.
- A final carousel slide.

The default video end-card hold should be approximately 1.5 seconds, consistent with §17.6. The duration must be configurable. A project may instead use a loop-friendly ending with no separate end card.

### 21.4 No automatic branding

Do not automatically add a logo, watermark, contact block or decorative overlay to every output. Branding is opt-in and controlled by the selected project profile.

---

# 22. Website DNA and no-repeat registry

For recurring website showcases, the project should retain a small record of the website's visual characteristics and previously used material. These records support consistency and reduce accidental repetition. They are not a design-generation system.

### 22.1 Website DNA record

Each target website may have a `website-dna.json` record containing:

- Website name and canonical URL.
- Last inspection date and website version or change fingerprint, where available.
- Typography notes and detected font families.
- Main and supporting colour values, where detectable.
- Image treatment and common image proportions.
- Layout characteristics and section structure.
- Motion and transition observations.
- Scroll behaviour and animation triggers.
- Notable visual elements worth preserving.
- Known capture issues and tested workarounds.

The record should distinguish measured facts from human observations. Do not infer a complete brand system from a single screenshot.

### 22.2 No-repeat registry

A `no-repeat.json` registry may record previously used:

- Hero frames.
- Section captures.
- Source image URLs or asset identifiers.
- Reel sequences.
- Carousel slide compositions.
- Opening and closing frames.
- Campaign-specific visual selections.

Each entry should include the project, output type, source section or asset, capture date and export identifier. Where possible, use stable source identifiers and image hashes rather than relying only on filenames.

The registry should warn about likely reuse. It must not block a deliberate repeat when the user explicitly chooses to reuse an asset.

### 22.3 Scope boundary

Website DNA and the no-repeat registry are lightweight project records. They do not require a database, account system, cloud service or content-management interface for v1.

---

# 23. Export organisation and production manifest

Every production run must create a predictable folder structure and a manifest describing what was captured and exported.

### 23.1 Recommended project structure

```text
nj-reels/
├── projects/
│   └── empathy-studio/
│       ├── capture.json
│       ├── website-dna.json
│       ├── no-repeat.json
│       ├── inspection.json
│       ├── captures/
│       │   ├── reels/
│       │   ├── carousel/
│       │   ├── full-screen/
│       │   └── covers/
│       ├── exports/
│       │   ├── final/
│       │   └── previews/
│       └── reports/
│           ├── capture-report.json
│           └── contact-sheet.jpg
├── presets/
│   ├── instagram-reel.json
│   ├── instagram-carousel.json
│   └── full-screen.json
├── scripts/
├── src/
└── project.md
```

The structure is a recommended default, not a requirement to create empty folders for outputs that were not requested. Each run should create only the folders it needs.

### 23.2 Naming convention

Use readable, filesystem-safe names. Recommended pattern:

`{project}-{output}-{sequence}-{date}-{version}`

Examples:

- `empathy-studio-reel-01-2026-12-24-v01.mp4`
- `empathy-studio-carousel-01-slide-01-v01.jpg`
- `empathy-studio-fullscreen-home-v01.png`
- `empathy-studio-contact-sheet-v01.jpg`

The exact date format and versioning convention should be consistent across the application. Do not overwrite a previous final export unless the user explicitly requests it or an explicit overwrite option is supplied.

### 23.3 Production manifest

Each run should produce a `manifest.json` recording:

- Project and run identifiers.
- Source URL and final URL.
- Capture script path and configuration version.
- Date and time of capture.
- Browser and Playwright versions.
- Viewport and device scale factor.
- Capture mode and framing strategy.
- Requested output profiles.
- Output filenames, dimensions, formats and durations where applicable.
- Frame rate and codec for video outputs.
- Colour metadata for video outputs.
- Warnings, retries and failed steps.
- Validation status.

The manifest must describe the actual output, not merely repeat the requested settings.

---

# 24. Reliability, recovery and quality control

The production tool should fail visibly and preserve useful diagnostic information. A partially completed run must not be reported as a successful final export.

### 24.1 Retry policy

Retries may be used for transient operations such as navigation, asset loading or a temporary browser failure. They must be bounded and recorded.

Do not retry deterministic errors indefinitely. Examples include:

- Invalid selectors.
- Missing required files.
- Unsupported output settings.
- Missing FFmpeg executable.
- Invalid capture-script structure.

### 24.2 Resume and partial output

Where technically safe, a failed run should preserve completed raw captures and report the exact failed step. A resume operation must verify that the source configuration and relevant capture settings have not changed before reusing earlier frames.

Never combine frames from incompatible viewport sizes, website versions or capture settings without an explicit warning.

### 24.3 Site change detection

The inspection stage may store a lightweight fingerprint based on the page title, section structure, key asset identifiers and other stable signals. On a later run, compare the new inspection with the previous record and warn when meaningful changes are detected.

A changed fingerprint is a warning, not an automatic failure. Websites can change legitimately between campaigns.

### 24.4 Disk and process safety

Before a large capture:

- Estimate the expected number of frames and approximate temporary storage requirement.
- Check available disk space where the operating system permits.
- Use a temporary run directory for incomplete output.
- Clean temporary files only after successful validation or an explicit cleanup request.
- Close browser processes and file handles after success or failure.

### 24.5 Quality report

Every production run should produce a machine-readable report and a concise terminal summary.

Minimum checks:

| Check | Expected result |
|---|---|
| Required assets | Loaded or explicitly reported |
| Fonts | Ready before capture; no unexpected late swap |
| Blank opening | None in a final Reel |
| Black or blank frames | None unless intentionally scripted |
| Frozen frames | None outside declared holds or waits |
| Selector failures | None for required steps |
| Dimensions | Match the actual output profile |
| Frame rate | Match requested export within defined tolerance |
| Duration | Match the timed script within defined tolerance |
| Codec and pixel format | Match the export contract |
| Colour tags | BT.709 for the standard Reel profile |
| Playback | File opens and decodes successfully |
| Contact sheet | Generated for visual review |

Automated checks cannot fully judge aesthetic quality. The report must distinguish machine-verified checks from items that require human review, including framing, visual rhythm, typography clipping and whether the website's motion feels correct.

### 24.6 Honest completion status

Use clear run states such as:

- `completed` — all required outputs passed automated validation.
- `completed_with_warnings` — outputs are valid, but non-blocking issues require review.
- `failed` — one or more required outputs could not be produced or validated.
- `partial` — some outputs were produced, but the full requested run did not complete.

Never label a partial or unplayed file as a verified final export.

---

# 25. Command-line interface additions

The CLI remains the primary interface for v1. It should remain small and predictable.

Proposed command shape:

```bash
# Inspect a website before capture
npx sitereel inspect --url https://empathy-studio.vercel.app/ --out ./projects/empathy-studio/inspection.json

# Produce a Reel
npx sitereel capture --script ./projects/empathy-studio/capture.json --profile instagram-reel --out ./projects/empathy-studio/exports/final/

# Produce carousel stills
npx sitereel capture --script ./projects/empathy-studio/capture.json --profile instagram-carousel --out ./projects/empathy-studio/exports/final/

# Produce full-screen captures and long-page slices
npx sitereel capture --script ./projects/empathy-studio/capture.json --profile full-screen --out ./projects/empathy-studio/exports/final/

# Validate an existing export
npx sitereel validate --input ./projects/empathy-studio/exports/final/
```

These are proposed command names, not a requirement to implement every command before the capture spikes are complete. Final argument names should be settled during implementation and documented consistently.

The CLI should support:

- Clear help output.
- Non-zero exit codes on failure.
- A quiet mode for automation and a readable default mode.
- Explicit output directories.
- A dry-run or validation mode where useful.
- No hidden network upload or remote processing.

---

# 26. Updated phases and implementation priority

The original Phase 0 spikes remain mandatory. The expanded output scope should be introduced incrementally rather than implemented all at once.

### Phase 0 — Capture feasibility

Complete S1–S4 from §9. Confirm the browser capture method, framing approach, animation reliability and export behaviour on the real target website.

**Exit condition:** one reliable Reel capture with a documented method and a validated output.

### Phase 1 — Reliable capture engine

Implement the CLI, capture-script parser, browser controller, selected FrameSource, FFmpeg encoder and validator.

**Exit condition:** repeatable Reel capture with honest validation and useful errors.

### Phase 2 — Website inspection and capture ergonomics

Add preflight inspection, section mapping, stable selector support, reusable step helpers and inspection reports.

**Exit condition:** a user can inspect a website and write a capture script without guessing every page coordinate.

### Phase 3 — Still-image production

Add 4:5 carousel stills, full-screen viewport capture, section stills and full-page slicing. Add contact sheets and manifests.

**Exit condition:** all requested still-image profiles export at their specified dimensions without unnecessary resizing or loss of source detail.

### Phase 4 — Framing and studio identity

Add framing controls, preview images, configurable identity profiles, optional covers and end cards.

**Exit condition:** a project can produce a consistent Reel and carousel package with optional studio attribution.

### Phase 5 — Production reliability

Add bounded retries, safe partial-output handling, site-change warnings, disk checks and expanded quality reports.

**Exit condition:** failed runs are diagnosable, previous exports are protected and completed outputs are clearly identified.

### Phase 6 — Optional interface

Consider a Tauri wrapper only after the CLI and production workflow prove useful in repeated real work. A GUI must not be a prerequisite for the core product.

---

# 27. Updated acceptance criteria

The expanded v1 is accepted only when the following have been demonstrated on the target website.

### Capture engine

- [ ] A URL and capture script launch a real Chromium browser.
- [ ] Fonts and critical assets settle before capture.
- [ ] Required selectors and steps are verified; missing required selectors fail clearly.
- [ ] Scroll-driven and interaction-driven animations appear in the captured result.
- [ ] Lenis or other smooth-scroll systems can be controlled reliably where present.
- [ ] The capture method produces stable, usable frames at the selected frame rate.

### Reel output

- [ ] A valid 1080 × 1920 MP4 is produced by default.
- [ ] H.264, yuv420p and BT.709 metadata are verified.
- [ ] Duration and frame rate match the configured script within the agreed tolerance.
- [ ] The opening frame is not blank or an unintended preloader.
- [ ] No unexplained frozen or missing sections appear.
- [ ] The video plays in a standard player and is checked on a real phone.

### Carousel output

- [ ] A sequence of 1080 × 1350 stills can be exported.
- [ ] Every slide is independently viewable at full resolution.
- [ ] Slide order is recorded in the manifest.
- [ ] Crop and focal settings are respected.
- [ ] A contact sheet is generated.
- [ ] Optional final-slide studio credit works without altering the raw source captures.

### Full-screen output

- [ ] A viewport screenshot can be exported at the configured source dimensions.
- [ ] A selected section can be captured independently.
- [ ] A long page can be captured and sliced without silently scaling it down.
- [ ] Slice order and overlap are recorded.
- [ ] Sticky and fixed elements are handled deliberately or reported as limitations.

### Production and reliability

- [ ] Website preflight produces an inspection report.
- [ ] A website DNA record can be stored and updated.
- [ ] A no-repeat registry can record previously used material and warn about likely duplicates.
- [ ] Project identity and credits are configurable and opt-in.
- [ ] Each run creates a manifest and quality report.
- [ ] Failed runs preserve useful diagnostics and do not claim success.
- [ ] Existing final exports are not overwritten without explicit permission.
- [ ] No upload, account, cloud service or remote processing is required.

---

# 28. Updated scope guardrails

The expansion does not change the non-goals in §2. The product still does not become:

- A timeline-based video editor.
- A multi-track editor or clip-trimming application.
- A general graphic-design application.
- A template marketplace or template builder.
- A generative image or copywriting system.
- A cloud rendering service.
- A social media scheduler or publisher.
- An analytics or campaign-management platform.
- A website builder or website redesign tool.

It may capture source material, select configured frames, crop and export stills, encode video, append configured credit frames and organise production files. It must not grow into a general-purpose editing suite.

The browser remains responsible for rendering the website. The production layer is responsible for packaging captured material into defined output formats. These responsibilities must remain separate.

---

# 29. Documentation updates

Keep documentation proportionate to the size of the project.

- `project.md` — product definition, scope, output contracts and acceptance criteria.
- `DECISIONS.md` — spike results and non-obvious technical decisions.
- `NOTES.md` — target-site behaviour, animation observations and known capture issues.
- `README.md` — installation, prerequisites, commands and a first working example.
- `presets/` — versioned output profile defaults.
- Project configuration files — capture scripts, website DNA, identity settings and no-repeat records.

Do not introduce heavyweight process documents unless real development experience demonstrates a need for them. Keep project notes factual and update them when a decision or observed behaviour changes.

---

# 30. Final product definition

nj-reels is a local website-to-social capture and production tool for high-end, design-led websites.

It uses a real browser to preserve each website's own typography, imagery, layout, interaction and motion. It can package that captured material into three primary forms: cinematic vertical Reels, 4:5 carousel stills and original-proportion full-screen captures, including long-page slices.

It supports inspection before capture, reproducible scripts, configurable framing, optional studio credits, organised exports and honest quality reports.

It is not a video editor and does not redesign the website. It does not impose a generic visual template. The source website remains the visual identity; nj-reels makes that identity easier to capture, review and publish in social formats.

**Definition of done:** a local command can inspect a target website, run a reproducible capture script and produce the requested validated output package — Reel, carousel, full-screen captures or a combination — with the source website's visual quality intact and all generated files clearly organised.
