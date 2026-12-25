# Capture spikes

Run these commands from the repository root. They are throwaway diagnostics, not the production CLI.

```bash
# Inspect both candidate target sites at mobile and desktop sizes
node scripts/spikes/inspect-targets.mjs

# Compare mobile, desktop-tall, and desktop-crop framing
node scripts/spikes/framing-spike.mjs

# Compare real-time screenshots, native video, and virtual-clock capture
node scripts/spikes/capture-method-spike.mjs screenshots
node scripts/spikes/capture-method-spike.mjs video
node scripts/spikes/capture-method-spike.mjs virtual

# Record a section-by-section animation walkthrough
node scripts/spikes/animation-spike.mjs
```

The virtual method waits for the target site's intro loader to finish in real time, then installs and pauses Playwright's clock. Each frame advances the fake clock by `1 / fps`, advances exposed CSS animations, and uses a native animation-frame paint wait before taking the screenshot.

Outputs and measurements are written under `out/spikes/`.
