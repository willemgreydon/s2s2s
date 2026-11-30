# Organic Signal Shapes — runtime assets (canonical)

This directory is the **exact expected location** for the approved canonical
artwork at runtime. It is consumed by the Organic Signal Engine
(`components/brand/signal-engine/`).

## Status: assets NOT present

As of EXP-04 the approved archive **`S2S2S_Organic_Signal_Shapes_20x_1280px.zip`**
(Figma page *16 · Organic Signal Shapes*) was not available in the repository or
any accessible project asset location, and no Figma integration was connected.
While absent, `CANONICAL_ASSETS_PRESENT` in `manifest.ts` is `false` and the
engine renders an **experimental, clearly-labelled** geometry adapter. The
experimental artwork is never presented as approved production branding.

## How to activate the canonical artwork

1. Place the 20 preserved, unmodified master PNGs under
   `assets/brand/organic-signals/masters/` (source of truth, never edited).
2. Copy / optimize each master into **this** directory using the stable id
   filenames below (1280×1280, transparent background preserved).
3. Set `CANONICAL_ASSETS_PRESENT = true` in
   `components/brand/signal-engine/manifest.ts`.

Optional responsive derivatives may be generated per width (128/256/512/1024);
the engine uses the 1280 master by default.

## Expected files (stable ids — must match `manifest.ts`)

```
s2s-signal-01-1280.png   s2s-signal-06-1280.png   s2s-signal-11-1280.png   s2s-signal-16-1280.png
s2s-signal-02-1280.png   s2s-signal-07-1280.png   s2s-signal-12-1280.png   s2s-signal-17-1280.png
s2s-signal-03-1280.png   s2s-signal-08-1280.png   s2s-signal-13-1280.png   s2s-signal-18-1280.png
s2s-signal-04-1280.png   s2s-signal-09-1280.png   s2s-signal-14-1280.png   s2s-signal-19-1280.png
s2s-signal-05-1280.png   s2s-signal-10-1280.png   s2s-signal-15-1280.png   s2s-signal-20-1280.png
```

Do not substitute generic blobs or arbitrary AI-generated assets for the
approved artwork. Do not alter the approved master PNGs.
