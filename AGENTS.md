# Otzar Sefarim — Agent Guidelines

## Modular Architecture Rule (Mandatory)
- **New files over bloating existing files**: Any new feature, modal, panel, helper, or API route MUST be placed in a dedicated new file (short, readable, single-responsibility modules) by default.
- **~1,000-line threshold**: NEVER bloat existing files that already exceed ~1,000 lines (such as `SearchModule.tsx`, `CatalogModule.tsx`, `LocationModal.tsx`, `volumeAndCoverage.ts`, `csvPatch.ts`, `server/index.ts`). When adding capability to them, extract the new UI component or server helper/route into a dedicated sub-file and wire it cleanly.

## Build & Verification Rules
- **Cloud Build Mandate**: Perform heavy builds (Electron installers, Windows `.exe`, Android APK, full dist bundles) EXCLUSIVELY in GitHub Actions (via commits/tags) and NEVER locally on the PC.
- **Fast Local Checks**: Always verify changes with `npx tsc --noEmit` and `npm run check:strings` (ensuring Desktop/Mobile dictionary parity).
