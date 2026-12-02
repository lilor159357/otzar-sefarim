# Otzar Sefarim — Agent Guidelines

## Modular Architecture Rule (Mandatory)
- **New files over bloating existing files**: Any new feature, modal, panel, helper, or API route MUST be placed in a dedicated new file (short, readable, single-responsibility modules) by default.
- **Keep modules concise (< ~900–1,000 lines)**: Do NOT re-bloat the core files refactored in Stages 1–4 (`SearchModule.tsx`, `CatalogModule.tsx`, `LocationModal.tsx`, `MapEditorModule.tsx`, `SettingsTab.tsx`, `server/index.ts`, `shared/torah/volumeAndCoverage.ts`, or `csvPatch.ts`). Place new UI or logic in the appropriate modular subdirectory:
  - `shared/torah/` (shared Desktop + Mobile domain logic, re-exported via `volumeAndCoverage.ts` when public)
  - `client/src/components/search/`
  - `client/src/components/catalog/`
  - `client/src/components/location/`
  - `client/src/components/map/`
  - `client/src/components/settings/`
  - `server/routes/` (register static `/api/books/*` and `/api/cabinets/layout/batch` routes strictly BEFORE parameterized `:barcode`/`:id` routes)
  - `server/db/`

## Build & Verification Rules
- **Cloud Build Mandate**: Perform heavy builds (Electron NSIS installers, Windows `.exe` packages, Android APKs, Gradle bundles) EXCLUSIVELY in GitHub Actions (via commits/tags) and NEVER locally on the PC.
- **Fast Local Checks (Mandatory after changes)**:
  1. `npm test` — runs fast unit tests (`tests/*.test.ts` via `tsx --test`, isolated temp DB, never touches real `data/otzar.db`).
  2. `npm run build` — runs `vite build && tsc --noEmit` in `C:\OtzarSefarim`.
  3. `npm run check:strings` — ensures Desktop/Mobile strings dictionary parity.
  4. `npx tsc --noEmit` in `C:\OtzarSefarimMobile` whenever `shared/` or Mobile code is touched.
