# nj-reels — Vibe Coder Instructions & UI/UX Implementation Addendum

This addendum extends `project.md`. It does not replace the original capture-engine specification. Keep the original sections intact and append this document, or merge the sections below into the master project specification.

---

## 18. Product interface direction

The first interface is a focused local desktop application for preparing and running website captures. It is not a video editor and must not imitate a complex editing workstation.

The workflow is:

1. Enter a website URL.
2. Inspect the website.
3. Choose what to capture.
4. Set the output format.
5. Preview framing and sequence.
6. Run the capture.
7. Review quality checks.
8. Open the exported files.

The CLI remains the reliable underlying interface. The GUI is a local control surface over the same capture and export services. Do not build a second capture implementation for the GUI.

### 18.1 Product principles

- Editorial, precise, calm and tool-like.
- The website being captured is the visual subject; application chrome stays quiet.
- One primary action per screen or state.
- Show technical detail when it helps a decision; keep low-level logs out of the main workflow.
- Never imply a capture, export or validation succeeded before it actually completes.
- Use progressive disclosure for advanced controls.
- Use explicit labels and units. Do not rely on icons alone.
- Every capture must be reproducible from a saved configuration.
- Work locally without account creation, cloud upload or a hosted backend.

### 18.2 Visual design direction

Use a restrained premium editorial software aesthetic, not a generic SaaS dashboard and not a video-editor interface.

Suggested design tokens:
- Background: warm off-white / paper.
- Main text: near-black.
- Secondary text: warm grey.
- Accent: restrained oxblood, deep burgundy or muted bronze.
- Borders: fine neutral lines.
- Typography: editorial display face for major headings paired with a highly legible sans-serif for controls and data.
- Spacing: generous outer margins and a consistent spacing scale.
- Corners: modest radius; avoid excessive pill shapes.
- Motion: short, purposeful transitions only.

Do not use generic purple gradients, glassmorphism, glowing borders, floating blobs, excessive rounded cards, decorative charts or template-marketplace styling.

### 18.3 Main application layout

Desktop-first layout:
- Left navigation: Overview, New Capture, Exports, Settings.
- Main workspace: current task and primary controls.
- Context panel: inspection results, selected mode, output summary or validation.
- Persistent activity area: current task, progress and meaningful status.

The layout must work at laptop widths. At narrow widths, collapse navigation and stack panels; do not merely shrink a three-column desktop layout.

### 18.4 Required screens

**A — New capture**
- URL field, prefilled with last-used URL but editable.
- Project name.
- Inspect website action.
- Recent projects or URLs.
- Local-only privacy note.
- Validate URL and supported schemes.
- Primary action: `Inspect website`.
- Do not begin a capture merely because a URL was entered.

**B — Website inspection**
Show:
- Page title and final resolved URL.
- Viewport and page dimensions.
- Detected sections and labels.
- Fonts and asset readiness.
- Detected animation technologies, when detectable.
- Sticky/fixed elements.
- Video, canvas and WebGL elements.
- Warnings and blockers.
- Last inspection time.

Allow section selection and refresh inspection. Treat detection as observation, not certainty. Label uncertain results `possible` or `not confirmed`.

**C — Capture setup**
Modes:
- Full-page cinematic scroll.
- Selected sections.
- Single section.
- Hero only.
- Interaction sequence.
- Full-screen page capture.
- Full-page still capture with automatic slicing.

Explain each mode in one short sentence. Show only settings relevant to the chosen mode: scroll speed, pauses, section order, interaction steps, viewport, framing and output settings. An ordered browser-action list is acceptable; a video-editing timeline is not.

**D — Framing and preview**
Show:
- Live preview of the target page at the selected viewport.
- 9:16 or 4:5 crop boundaries.
- Instagram top, bottom and right-side safe-zone guides.
- Current focal area and section.
- Desktop/mobile viewport selector.
- Fit, fill and crop controls where supported.

Framing must be adjustable per section. Preserve source pixels and do not modify the source website. If automatic focal detection is uncertain, warn and allow manual adjustment.

**E — Run capture**
Show:
- Source URL, capture mode, output format and dimensions.
- Current stage and current step/section.
- Frames captured / expected, when available.
- Elapsed time.
- Remaining-time estimate only when defensible.
- Cancel action, with confirmation if partial output may remain.

Use honest stages such as `Inspecting`, `Preparing`, `Capturing`, `Encoding`, `Validating`. Never invent percentage progress.

**F — Results and quality control**
Show:
- Output files and paths.
- Actual dimensions, aspect ratio, codec and frame rate.
- Actual duration and file size.
- Validation pass/fail/warning results.
- Contact sheet.
- MP4 playback preview.
- Open output folder and reveal report actions.
- Re-run with same settings.

A file existing is not proof that it is playable.

**G — Exports**
A searchable local list with project, website, export type, date, dimensions, duration, validation status and file location. No cloud asset management or collaboration in v1.

**H — Settings**
- FFmpeg and ffprobe detection.
- Browser installation status.
- Default output directory.
- Default frame rate and quality.
- Default viewport profile.
- Local project directory.
- Optional studio identity settings.
- Diagnostic logs.

No accounts, billing, cloud sync or analytics.

---

## 19. Output modes and export contracts

Keep capture and presentation/export responsibilities separate. The capture engine produces source assets that feed different output formats.

### 19.1 Instagram Reel
- 9:16, default 1080 × 1920.
- 30 fps default; 60 fps only when capture and source motion support it.
- MP4 / H.264 / yuv420p.
- BT.709 conversion and tags.
- Configurable duration.
- Optional cover.
- Optional single audio track, muted by default.
- Preview top, bottom and right-side Instagram safe zones.

### 19.2 Instagram carousel
- 4:5, default 1080 × 1350 per slide.
- PNG or high-quality JPEG.
- Each slide is an independent image file.
- Preserve original source detail; do not use video compression for stills.
- Allow selected website sections or chosen frames to become slides.
- Consistent dimensions and sequence numbering.
- A carousel is a collection of stills, not a video timeline.
- User selects slide count or source sections. Do not invent marketing copy or place decorative text over the website.

### 19.3 Full-screen page capture
Support:
- Full-page PNG where browser and memory limits allow.
- Full-page JPEG when smaller output is required.
- Section-level PNG/JPEG files.
- Original viewport screenshots.
- A manifest containing dimensions, source URL and section details.

Very long pages may exceed browser screenshot or image-dimension limits. In that case, capture overlapping vertical tiles and stitch only when the result can be validated. Preserve original tiles.

### 19.4 Automatic full-page slicing
- Inspect document height and section boundaries.
- Capture at a consistent CSS viewport width.
- Generate slices at the requested target aspect ratio.
- Prefer boundaries between sections.
- Avoid cutting through headings, faces, logos and important content when detectable.
- Permit manual adjustment of slice boundaries.
- Preserve overlap metadata where tiles are used.
- Export a contact sheet.
- Record source URL, viewport, scale and slice coordinates.

Automatic slicing is a convenience, not a guarantee of perfect editorial composition. Always provide a review step.

### 19.5 Covers and end cards
Covers and end cards are export assets, not part of browser capture.
- Extract a cover from a chosen frame or still.
- Allow a user-supplied logo or identity asset.
- Keep website content visually dominant.
- Do not add a default overlay to every capture.
- Studio credit is opt-in per project or preset.
- Never fabricate logos, contact details or brand assets.

---

## 20. Empathy Studio production preset

Empathy Studio is the first production preset, not a hard-coded dependency of the capture engine.

- Studio: Empathy Studio
- Website: https://www.empathystudios.com/
- Email: info@empathystudios.com
- Phone: +91 9833274306
- Additional phone: +91 9833274305

The preset may provide a logo asset path, approved type and colour references, optional end-card layout, contact details and default export naming.

Rules:
1. Do not inject studio credit into the captured website.
2. Do not overlay studio identity on every frame.
3. For a branded campaign, the final carousel slide should carry the studio credit.
4. For a branded reel, the closing credit should be clear and restrained.
5. Contact information must be editable and must not be guessed.
6. Non-Empathy projects must be able to disable the preset completely.
7. Keep the capture engine brand-neutral.

---

## 21. Website DNA and no-repeat registry

These are lightweight project records, not an AI art-direction system.

### 21.1 Website DNA record
Store a versioned JSON record per website:
- Canonical URL and page title.
- Last inspected timestamp.
- Page dimensions.
- Section IDs, labels and order.
- Detected font families.
- Detected colour samples where available.
- Animation observations.
- Media and asset observations.
- Responsive viewport observations.
- Known capture issues.
- User-authored notes.

Do not infer a complete brand identity from sampled CSS. Separate automated observations from user notes.

### 21.2 No-repeat registry
Track:
- Source URL and capture date.
- Output type.
- Source section or selector.
- Frame timestamp or screenshot coordinates.
- Export filename.
- Campaign/project label.
- Optional user note.

Warn about repeated source material, but do not block reuse; intentional reuse must remain possible.

### 21.3 Versioning
When a website changes, retain the previous inspection and create a new version. Never silently overwrite the only copy of an earlier DNA record.

---

## 22. Project files and output organisation

Suggested structure:

```text
nj-reels/
├── project.md
├── README.md
├── DECISIONS.md
├── NOTES.md
├── package.json
├── tsconfig.json
├── src/
│   ├── cli/
│   ├── capture/
│   ├── inspection/
│   ├── framing/
│   ├── export/
│   ├── validation/
│   ├── presets/
│   └── shared/
├── ui/
│   ├── demo/
│   │   └── index.html
│   └── app/
├── scripts/
│   └── empathy-studio.json
├── presets/
│   ├── instagram-reel.json
│   ├── instagram-carousel.json
│   └── full-screen.json
├── projects/
│   └── empathy-studio/
│       ├── capture.json
│       ├── website-dna.json
│       ├── no-repeat.json
│       ├── captures/
│       │   ├── frames/
│       │   ├── sections/
│       │   ├── full-screen/
│       │   └── tiles/
│       ├── exports/
│       │   ├── reels/
│       │   ├── carousel/
│       │   ├── full-screen/
│       │   ├── covers/
│       │   └── end-cards/
│       └── reports/
│           ├── capture-report.json
│           ├── export-manifest.json
│           └── contact-sheet.jpg
└── out/
    └── temporary/
```

Generated files should not be committed to Git by default. Ignore temporary frames, large video exports, caches and local machine configuration. Keep reproducible scripts and project metadata under version control.

Each export manifest records source URL, capture script path and version/hash, date/time, browser and capture method, viewport, device scale factor, frame rate, output dimensions/format, FFmpeg version, validation results, warnings/errors and output paths.

---

## 23. Reliability, errors and recovery

Distinguish failed capture, partial capture and successful capture with warnings.

### 23.1 Error categories
Use stable machine-readable codes for invalid URL, navigation failure, timeout, browser unavailable, FFmpeg/ffprobe unavailable, missing selector, unsupported interaction, asset/font loading failure, frame capture failure, encoding failure, validation failure, disk space/write permission failure and unsupported dimensions.

Each error includes a readable message, code, failed step ID when applicable, relevant URL/selector when safe, corrective action and report/log location. Never log passwords, cookies, authorization headers or secrets.

### 23.2 Retry rules
- Retry only operations safe to retry.
- Use a bounded retry count and record every retry.
- Never silently skip failed steps.
- Do not automatically retry clicks or form submissions that could cause external side effects.
- Allow a failed capture to restart from the beginning.
- Resume an intermediate capture only when browser state and timing can be proven reproducible.

### 23.3 Cancellation
Cancellation must stop browser and encoder cleanly, close file handles and mark partial output incomplete. Never present partial output as a final export.

---

## 24. Vibe-coder implementation instructions

This is the implementation contract for any AI coding agent or vibe-coding environment working on nj-reels.

### 24.1 Read before coding
1. Read the complete `project.md`.
2. Read `DECISIONS.md` and `NOTES.md` if present.
3. Inspect the repository and identify existing implementation.
4. Identify actual runtime, scripts and dependencies.
5. Do not assume the repository is empty.
6. Do not replace working code merely to match a preferred architecture.
7. Report conflicts with this specification before destructive changes.

This is a local website capture and asset production tool. It is not Reel Studio and must not become a general video editor.

### 24.2 Work in approved stages

**Stage 1 — Repository audit and technical spikes**
- Inspect repository and runtime.
- Confirm Node.js/TypeScript setup.
- Confirm Playwright/Chromium availability.
- Confirm FFmpeg and ffprobe availability.
- Test the actual Empathy Studio target website.
- Complete capture-method and framing spikes.
- Record measured results in `DECISIONS.md`.

Do not claim a spike is complete without running it and inspecting its output.

**Stage 2 — Capture engine**
- Implement URL validation and browser lifecycle.
- Implement page readiness checks.
- Implement website inspection and section discovery.
- Implement deterministic capture steps.
- Implement selector-based scrolling and interactions.
- Implement cancellation and clear errors.
- Keep the engine independent of the GUI.

**Stage 3 — Export pipeline**
- Implement Reel export.
- Implement carousel still export.
- Implement full-screen screenshots.
- Implement full-page slicing.
- Implement covers and optional end cards.
- Implement FFmpeg encoding and ffprobe validation.
- Generate manifests and contact sheets.

**Stage 4 — UI implementation**
- Use `ui/demo/index.html` as the visual and interaction reference.
- Connect controls to real application services.
- Keep GUI a thin client over the same engine used by CLI.
- Show actual inspection, capture and export states.
- No important production control may remain a decorative mock button.

**Stage 5 — Verification**
- Run real captures against the target website.
- Inspect exported video and still images.
- Test on a real phone for Instagram safe-zone/upload behaviour.
- Test failure paths.
- Verify output files and reports.
- Update documentation with what was actually tested.

Do not jump directly to UI polish and present it as proof that the capture engine works.

### 24.3 Code and architecture rules
- TypeScript and Node.js for the core.
- Playwright with Chromium for capture.
- FFmpeg and ffprobe for encoding and validation.
- Separate capture, inspection, framing, export and validation modules.
- JSON capture scripts remain the reproducible source of truth.
- Reuse the same services from CLI and GUI.
- Avoid React, Zustand, WebGL or video-editing libraries in the capture engine.
- If a GUI framework is approved later, keep it separate from browser capture logic.
- Use typed interfaces for scripts, steps, inspection results, exports and reports.
- Validate external input at boundaries.
- Use clear error types and stable error codes.
- Avoid speculative frameworks and unnecessary abstractions.
- No plugin system, cloud backend, account system or database for v1.

### 24.4 UI and UX rules
- Match the visual direction and layout in `ui/demo/index.html`.
- Treat the demo as a design reference, not a functioning capture backend.
- Preserve the quiet editorial visual language.
- Do not redesign it into a generic SaaS dashboard.
- Use real labels, useful empty states and meaningful loading states.
- Provide keyboard access and visible focus states.
- Use semantic HTML and accessible contrast.
- Support desktop and laptop widths.
- Never show fake progress, fake inspection results or fake successful exports in production.
- Clearly distinguish demo data from real capture data.
- Confirm destructive actions and cancellations where partial output may be lost.

### 24.5 File delivery rules
When implementing a feature:
- Inspect relevant existing files first.
- Make the complete change, not just a snippet.
- Preserve unrelated working functionality.
- Do not create duplicate components or parallel implementations.
- Include required imports, types, styles and configuration.
- Run relevant checks and report actual results.
- List files created, changed and removed.
- Identify anything not tested.
- Never claim the app works unless it has been run.

Do not mark imagined features complete. Keep `project.md` aligned with implemented behaviour and record significant technical choices in `DECISIONS.md`.

### 24.6 Scope protection
Out of scope unless explicitly approved:
- Timeline editing, multi-track editing, clip trimming or transitions editor.
- AI-generated imagery or marketing copy.
- Cloud rendering, accounts, teams or collaboration.
- Social publishing, scheduling or analytics.
- Template marketplace.
- General-purpose video editing.
- Automatic redesign of the source website.

The app captures and packages the website's own visual output. It does not redesign the source website or replace a creative editing application.

### 24.7 Required implementation handoff
At the end of each stage, report:
1. What was implemented.
2. Files created or modified.
3. Commands run.
4. Tests actually passed.
5. Tests not run.
6. Known limitations.
7. Next recommended stage.

Do not proceed to a new major stage if unresolved failures invalidate the previous stage.

---

## 25. Demo UI prototype specification

The standalone HTML prototype is `ui/demo/index.html`. It is a visual and interaction prototype for the local desktop application. It is not connected to Playwright, FFmpeg or the file system.

The demo communicates:
- Sidebar navigation.
- Current project and URL.
- Capture mode selection.
- Output format selection.
- Website preview area.
- Safe-zone/framing indicators.
- Inspection summary.
- Capture action and status.
- Recent export activity.

Prototype interactions:
- Navigation changes the visible workspace.
- URL field accepts input.
- Capture mode can be selected.
- Output format can be changed.
- Safe-zone guides can be toggled.
- Inspect and capture actions show clearly labelled demo states.
- Export rows can reveal details.

All sample results must be visibly identified as demo data. The prototype must not pretend it captured a live website.

---

## 26. UI acceptance criteria

The UI prototype is accepted when:
- The primary workflow is understandable without instructions.
- URL field and primary action are immediately identifiable.
- Capture modes are clearly distinguished.
- Reel, carousel and full-screen outputs are understandable.
- Preview communicates framing and safe zones.
- Inspection panel communicates useful page information.
- Capture states are visible and understandable.
- Demo data cannot be confused with real results.
- Layout works at desktop and laptop widths.
- Keyboard focus and basic accessibility are present.
- No decorative control appears interactive unless its prototype interaction works.

The production GUI is accepted only when controls are connected to real application services.

---

## 27. Production quality gates

### Capture
- [ ] Website loads at intended viewport.
- [ ] Fonts are ready before recording.
- [ ] Images and critical assets are loaded.
- [ ] Lazy-loaded content is handled.
- [ ] Section transitions are visible.
- [ ] No unexplained blank or frozen frames.
- [ ] Repeated runs are visually equivalent within documented tolerance.

### Reel export
- [ ] 1080 × 1920.
- [ ] H.264 and yuv420p.
- [ ] BT.709 tags.
- [ ] Correct frame rate and duration.
- [ ] Playback verified.
- [ ] Safe zones reviewed on a phone.

### Carousel export
- [ ] Every slide is 1080 × 1350 by default.
- [ ] Still images are not unnecessarily video-compressed.
- [ ] Slide sequence is correct.
- [ ] No accidental duplicates.
- [ ] Text and focal subjects are not unintentionally cropped.
- [ ] Contact sheet is generated.

### Full-screen export
- [ ] Source viewport and scale are recorded.
- [ ] Full-page output or tiles are complete.
- [ ] Tile order and overlap are correct.
- [ ] No missing page regions.
- [ ] Original tiles are preserved when stitching is used.

### Project and file handling
- [ ] Output paths are correct.
- [ ] Manifests are generated.
- [ ] Temporary files are handled safely.
- [ ] Partial exports are marked incomplete.
- [ ] No credentials or sensitive browser data appear in reports.

---

## 28. Recommended development priorities

| Priority | Capability | Reason |
|---|---|---|
| P0 | Repository audit and capture spikes | Validate technical foundation |
| P0 | Reliable website inspection | Understand source before capture |
| P0 | Reliable Reel capture | Prove original product promise |
| P0 | Export validation | Ensure output is usable |
| P1 | Full-screen capture | High-value still workflow |
| P1 | Full-page slicing | Useful social content from long pages |
| P1 | 4:5 carousel export | Adds output without a video editor |
| P1 | Framing preview | Prevents poor crops |
| P1 | Contact sheets and manifests | Review and repeatability |
| P2 | Website DNA and no-repeat registry | Supports repeat campaigns |
| P2 | Empathy Studio preset | Streamlines branded delivery |
| P2 | Desktop GUI integration | Only after engine reliability |
| P3 | Batch capture | After single-project workflow is stable |

A capability moves to complete only after its acceptance criteria are demonstrated.

---

## 29. Definition of the expanded product

nj-reels is a local website capture and social asset production tool. It preserves the website's own visual design, typography, movement and interactions while producing:
- Cinematic 9:16 MP4 Reels.
- 4:5 Instagram carousel slides.
- Full-screen website captures.
- Full-page screenshots and automatically sliced image sequences.
- Covers, contact sheets and optional studio end cards.
- Reproducible scripts, manifests and quality reports.

It is deliberately not a video editor, cloud service or general creative suite.

Its value is turning a well-designed website into accurate, high-quality visual material with minimal manual capture work.

---

## 30. Final implementation instruction

Build the capture engine first and prove it on the actual Empathy Studio website. Build the interface as a clear control surface over that engine. Expand export formats without compromising capture fidelity.

The quality standard is not whether the interface looks finished or whether an MP4 file exists. The standard is whether the output faithfully preserves the source website and is technically and visually ready to use.

**Capture faithfully. Frame intelligently. Export cleanly. Verify honestly.**
