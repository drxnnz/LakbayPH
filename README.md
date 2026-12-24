# Lakbay PH

A free Philippine geography study app - provinces, capitals and regions - that works on phones, tablets and desktops, and keeps working offline once installed.

Formerly *Explore Philippines Map*. The rename only touches user-facing text; stored data keys (`pmm-*`) are intentionally unchanged so existing users keep their name, settings and history.

## Repository layout

| Path | What it is |
|------|------------|
| `/` (root) | The app. Plain ES modules (`js/`), one stylesheet (`app.css`), a custom canvas vector map (`js/map.js`), PWA service worker (`sw.js`). |
| `data/` | Per-region province boundaries + NCR city polygons (GeoJSON), loaded on demand. |
| `legacy-v1/` | The previous single-file app + admin dashboard and Supabase setup, kept as a backup. |
| `docs/RECOMMENDATIONS.md` | Keep/remove review, naming, architecture and roadmap. |

## Run locally

No Node required:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/serve.ps1 -Port 8080
```

Then open <http://localhost:8080/>.

The service worker needs `localhost` or HTTPS, so use the server rather than opening the file directly if you want to test offline/install.

## Rebuild map data

```powershell
# Per-region province boundaries (geoBoundaries + PSA fallback)
powershell -ExecutionPolicy Bypass -File scripts/build-boundaries.ps1
powershell -ExecutionPolicy Bypass -File scripts/build-detail.ps1

# NCR city polygons
powershell -ExecutionPolicy Bypass -File scripts/build-ncr.ps1
```

## Deploy

Static hosting (Vercel is already configured via `vercel.json`, framework `null` - it serves the repository root). HTTPS is required for install and offline caching.

## Data & credits

- Province boundaries: [geoBoundaries](https://www.geoboundaries.org) PHL ADM2 (CC-BY 4.0), simplified per region by `scripts/build-detail.ps1`. PSA-derived TopoJSON from [philippines-json-maps](https://github.com/faeldon/philippines-json-maps) fills the few provinces the ADM2 release lacks (Maguindanao del Norte/Sur).
- NCR city polygons: geoBoundaries ADM3 (CC-BY 4.0) merged per city by `scripts/build-ncr.ps1` (Manila = its 14 ADM3 districts, grouped as one city). The original legacy 17-city file is kept as `data/ncr-cities.geo.json.legacy-backup.json`.
- Typefaces: Inter (SIL OFL, `assets/fonts/OFL.txt`), Nunito and Caveat (SIL OFL), loaded only when selected.
- Made by **Edrian DC. Pantoja** - Bulacan State University, Main Campus.
