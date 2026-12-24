# Lakbay PH - rebuild review & recommendations

Review of the legacy single-file app (`/index.html`, 20.5k lines / ~1 MB / 89 style blocks) and the rebuild in `/v2`. Sections: what shipped, naming, keep vs remove, architecture, cross-platform, performance, UX, security, known gaps, roadmap.

## 1. What the rebuild already does

- **Stack**: plain HTML + CSS + ES2022 modules. No framework, no bundler, no runtime dependency except `topojson-client` (7 KB, vendored). Types come from JSDoc (`// @ts-check`), so VS Code type-checks without a build step.
- **Map**: canvas renderer (`js/map.js`, rebuilt after the SVG version painted only a subset of provinces). One `Path2D` per province, single-pass paint, pointer pan with inertia, smoothed wheel/buttons zoom, two-finger pinch, keyboard pan/zoom, province picking, dimming outside the focused region. No labels and no marker circles on the map - names live in the prompt/info text. No Leaflet, no satellite tiles, crisp at any zoom.
- **Complete modes**: map pinning, type mode, guess the region, PH marathon, review map, plus speedrun timers.
- **Data**: all 17 regions and 99 study items. Province geometry is real sourced vector data: geoBoundaries PHL ADM2 (CC-BY 4.0) simplified per region, with PSA-derived TopoJSON filling the provinces that release lacks; NCR uses the 17-city GeoJSON. Boundaries are lazy-loaded only when a region is opened.
- **PWA**: `manifest.webmanifest` + `sw.js`. Installable on Android/desktop, "Add to Home Screen" on iOS, and offline after the first visit.
- **Design**: warm paper/ink palette with an orange accent, Inter everywhere (self-hosted), flat surfaces, no glassmorphism or gradient glow. Light and dark themes.

## 2. Naming

**Recommended: Lakbay PH** (`lakbay` = journey / to travel). Applied to the v2 title, brand, manifest and welcome copy.

Why: the old name describes the map ("Explore Philippines Map") instead of the activity; it is long in a home-screen label, hard to say in a chat, and collides with generic "explore country" apps. A single Filipino word is memorable, pronounceable, and fits a study/quiz product.

Alternatives if you want a different direction: **Isla PH**, **MapaPH**, **Puntahan**, **Sagisag** (symbol/mark). Keep the `PH` suffix only if discoverability matters; "Lakbay" alone reads cleanly.

Important: **do not rename internal keys** (`pmm-settings-v5`, `pmm-score-history-v1`, Supabase tables `pmm_*`) without a migration. They identify existing users' data. Rename user-facing text only until you deliberately version the storage schema (v2 uses `lakbay.*` keys and starts fresh).

## 3. Keep vs remove (legacy app)

### Keep - these are the product

- The five modes and their flows: pin, type, guess region, marathon, review.
- The geography dataset: 17 regions, provinces, capitals, coordinates, NCR city polygons.
- History + "review suggestions" (missed answers aggregated).
- Settings that change play: theme, accent, sound, auto-next, shuffle, speedrun countdown.
- The welcome name gate - but make it local-only (v2 does).
- Admin dashboard and Supabase tracking, **if** they are still wanted; they should not live in the main HTML.

### Remove / replace

| Remove | Why | Replace with |
|--------|-----|--------------|
| Satellite tile layer | Raster, heavy on low-end devices, zoom-dependent quality, and it shipped with empty attribution (a licensing problem with Esri World Imagery) | Vector SVG map (done in v2) |
| 89 `<style>` blocks with override generations (`V44`, `V45`, `V83`, `final-...`) | Nobody can predict which rule wins; every fix appends more CSS | One stylesheet with tokens (v2) |
| Glassmorphism, backdrop blur, glow shadows | Expensive to composite, especially on budget Android | Flat surfaces + hairline borders (v2) |
| Gradient-filled hero text and ambient gradient background | Low contrast in light mode and the "AI slop" look | Solid ink type + one warm accent (v2) |
| Base64-embedded portrait photos | Large payload in the HTML | Text credit, optional small image |
| Emoji as structural icons (header, tabs) | Different on Windows/Android/iOS | Inline SVG sprites (v2 header) |
| Duplicate implementations (`nextWholeQuestion` vs `...V44` vs `...V45`, `sync` vs `syncNavState`) | Dead code; fixes land in the wrong copy | One function per behavior |
| Inline `onclick=` / `style=` everywhere | Hard to update, blocks CSP hardening | Event delegation + CSS classes |
| Hard-coded Supabase URL/key in the main file | Couples the study app to a backend; the host currently does not resolve (NXDOMAIN) | Optional tracking module, opt-in |
| Stale boundary fallback (`2023/...` path) | Silently 404s | Fixed path + local data (legacy), per-region local files (v2) |
| Literal `\n` before the tracking script | Rendered a stray "n" at the page bottom | Removed |

## 4. Architecture - long-term and maintainable

The v2 structure is deliberately boring and durable:

```
v2/
  index.html            semantic shell, one stylesheet, one module entry
  app.css               design tokens + components + responsive rules
  js/
    data.js             geography dataset (data only)
    geo.js              boundary loading, caching, name matching
    map.js              canvas map engine (projection, gestures, hit-testing)
    quiz.js             pure quiz logic (no DOM)
    store.js            versioned localStorage
    app.js              controller: screens, session, rendering
  data/topo/*.json      vector boundaries, one file per region
  scripts/              PowerShell build/serve utilities
```

Principles worth keeping:

1. **One responsibility per module.** `quiz.js` has no DOM; `map.js` has no quiz rules; `store.js` is the only place that touches storage.
2. **Data is data.** Geography and boundaries are static files, not code inside an HTML file.
3. **No build step until it earns its place.** ES modules + JSDoc types run everywhere and are cheap to maintain. Move to TypeScript/Vite when you need tests, minification or npm packages - the module boundaries make that migration mechanical.
4. **Versioned storage keys** (`lakbay.settings.v1`) so schema changes can migrate rather than break.

Next maintainability steps: add Vitest (or Node's test runner) for `quiz.js` and `store.js`, a GitHub Actions workflow that deploys to Vercel, and a Lighthouse budget check.

## 5. Cross-platform

- **Breakpoints**: mobile-first; 640 px (phones → tablets) and 900 px (tablet → desktop) plus a landscape-phone query. Desktop uses the full width with fluid gutters (max 1480 px), not a fixed narrow column.
- **Safe areas**: `env(safe-area-inset-*)` with `viewport-fit=cover` for notches and gesture bars.
- **Viewport units**: `100dvh` for full-height screens so mobile browser chrome does not clip the quiz.
- **Input**: `touch-action: manipulation`, 16 px inputs on coarse pointers (stops iOS zoom-on-focus), 44 px touch targets, `hover`/`pointer` media queries so touch devices do not get sticky hover states.
- **Keyboard**: focus-visible rings, Enter submits, 1-5 selects guess choices, arrows pan the map, +/- zoom, Escape closes sheets.
- **PWA**: installable on Android/desktop; iOS uses Share → Add to Home Screen (the settings sheet shows that hint). Offline shell + boundary data after first use.

Test matrix worth running before each release: iPhone SE (smallest), iPhone 15 (notch), Android Chrome mid-range, iPad, 1366×768 laptop, 1920 desktop, and 320 px width in devtools.

## 6. Performance (low-end devices)

Kept intentionally small:

- No framework runtime, no map library, no tile images, no raster map.
- One CSS file, one SVG layer, no backdrop filters, few shadows.
- Boundaries load per region on demand (avg ~75 KB, gzipped by the host) instead of a 1.2 MB bundle.
- Inter latin subset is 48 KB and self-hosted.
- Service worker caches the shell and visited regions, so repeat visits are near-instant and offline.

Old vs new roughly: legacy ≈ 1 MB HTML + ~1.4 MB CDN libraries + satellite tiles vs v2 ≈ 20 KB HTML + 28 KB CSS + ~55 KB JS + 48 KB font + one region of boundary data.

Further wins when needed: split the welcome/settings markup out of the initial HTML, `content-visibility: auto` on inactive screens, and preloading only the first region's boundary. Measure with Lighthouse on a throttled mobile profile; track LCP, INP and CLS.

## 7. UX / UI notes

- iOS-style grouped surfaces, spring press states, bottom sheets on phones and pop-in dialogs on desktop, plus View Transitions where supported (all progressive enhancement).
- The map is the focus: no chrome overlaps it, bottom actions respect the gesture bar.
- Contrast: the previous light hero used a white/cyan gradient on a pale background; v2 uses solid ink on paper.
- Known UX gaps: the pin-mode Hint/Reveal assists exist, but map picking is pointer-only (add a "choose from list" fallback for keyboard/screen-reader users); the speedrun score is a simple correct-count.

## 8. Privacy & security

- Supabase **publishable** keys are meant for the browser; `service_role` must never ship in HTML (the legacy docs say this correctly).
- The legacy app uploads the visitor's name for anonymous tracking. v2 stores the name locally only - less data, less liability. If tracking returns, make it explicit/opt-in.
- The configured Supabase host currently does not resolve, so tracking silently fails in the legacy app. Either fix the URL or remove the integration.
- Admin access through PostgreSQL functions with hashed credentials is reasonable; add rate limiting on login attempts and keep RLS enabled on all tables.
- If satellite imagery is ever used again, keep the provider attribution visible (it was intentionally emptied in the legacy code).

## 9. Known gaps in v2

- Tracking/admin dashboard not ported (the live app still has it; v2 keeps the name local).
- No automated tests yet.

## 10. Suggested roadmap

1. Promote `v2/` to the repository root; move the legacy app to `legacy/`.
2. Add tests for `quiz.js` + `store.js`; wire a deploy workflow.
3. Add hint/reveal and a keyboard-accessible alternative to map picking.
4. Fill any remaining upstream boundary gaps (currently none - all 99 items resolve).
5. Re-add tracking/admin as an optional module if still wanted.
6. Introduce TypeScript + Vite only when the build step buys something concrete (tests, minification, npm packages).
