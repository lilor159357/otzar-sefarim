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

## Release Notes / "What's New" Rule (Mandatory for Releases)
- **NEVER bump, tag, or push a release without writing real Hebrew release notes first**:
  1. Prepend a `## מה חדש בגרסה X.Y.Z` section at the top of `RELEASE_NOTES.md` with clear, user-friendly Hebrew bullet points summarizing every new feature, fix, and UI improvement in that version (no generic fallback text).
  2. Add the matching `"X.Y.Z": [ ... ]` entry at the top of `VERSION_HIGHLIGHTS_FALLBACK` in `server/sync/releaseNotes.ts` so the in-app What's New modal always shows accurate highlights even offline.
  3. Verify `RELEASE_NOTES.md` extraction locally (`GITHUB_REF_NAME=vX.Y.Z node scripts/extract-release-notes.mjs`) and confirm `npm test` passes `tests/releaseNotes.test.ts` before tagging.
  4. Keep `C:\OtzarSefarimMobile\RELEASE_NOTES.md` updated before tagging any Mobile release.
