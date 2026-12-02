# סיכום מקיף של פרויקט "אוצר ספרים" (Otzar Sefarim) — מסמך התמצאות למפתחים ול-AI

מסמך זה מרכז את הארכיטקטורה העדכנית, מבנה הקבצים המודולרי, סכימת מסד הנתונים, מסלולי ה-API, מערך הבדיקות, ותהליכי הבנייה והעדכון של **"אוצר ספרים"** (מערכת ניהול ספרייה תורנית אופליין-פירסט לדסקטופ Windows + אפליקציית מובייל נלווית).

---

## 1. סקירת המערכת והפלטפורמות
- **אפליקציית דסקטופ (`C:\OtzarSefarim`, גרסה `1.0.55`)**:
  - מעטפת **Electron** (`electron/main.ts`) המריצה שרת **Express** מקומי (`server/index.ts`, ברירת מחדל `127.0.0.1:4747` או פורט פנוי סמוך) וממשק **React 19 + TypeScript + Tailwind CSS v4 + Vite 6**.
  - ממשק עברי מלא ב-RTL, ערכות נושא מובנות (כתום-אוצר, כחול קלאסי, ירוק זית) + מצב כהה (Dark Mode).
  - הפרדה מלאה בין **עמדת קיוסק/משתמש רגיל** (חיפוש, מפה, השאלה והחזרה) לבין **מצב מנהל מוגן PIN** (`x-admin-token`, כניסה דרך `Ctrl+Shift+A` או כפתור המנעול, PIN ברירת מחדל `1234`).
- **אפליקציית מובייל נלווית (`C:\OtzarSefarimMobile`, גרסה `1.0.25`)**:
  - **React + Vite + Capacitor Android** (תיקיית Android + בנייה ב-GitHub Actions), מסונכרנת מול הדסקטופ דרך **Firebase Firestore** ו-QR Pairing, וחולקת לוגיקת ליבה ומחרוזות מתוך `shared/`.
- **Offline-First SQLite**:
  - שכבת אחידה (`server/db/adapter.ts`) עם שרשרת גיבוי אוטומטית: `better-sqlite3` ← `node:sqlite` (Node 26 המובנה) ← `sql.js` (WASM טהור).
  - נתיב מסד הנתונים בדסקטופ: `data/otzar.db` (עם WAL, טבלת `sync_outbox` לסנכרון דלתא וגיבויים אוטומטיים לפני פעולות קריטיות).

---

## 2. מבנה תיקיות מודולרי עדכני (אחרי פיצול שלבים 1–5)

### א. שכבה משותפת (`shared/`)
- **`shared/torah/`**:
  - `volumeAndCoverage.ts` — **Facade Re-export** השומר 100% תאימות ייבוא לדסקטופ ולמובייל ומאחד את 7 תתי-המודולים הבאים:
    - `gematriaAndCanon.ts` — גימטריה (`1–999`), דירוג סדרות/מסכתות/חומשים/שו"ע/רמב"ם קנוני, ומיון כרכים טבעי.
    - `setSorting.ts` — השוואת ספרים בסט (`compareSetBooks`, `compareSetBooksByVolume`, `compareCatalogBooksByVolume`).
    - `coverageParsing.ts` — פרסור ונירמול טווחי סימנים/דפים (`parseCoverageRanges`, `normalizeCoverageRange`, `matchCoverageRange`) כולל הגנה על מילים כמו `עד`/`של`/`על`/`רב`/`נח`.
    - `coverageInference.ts` — הסקת כרך מטווח, זיהוי חוסרים ואנומליות בסטים (`computeMissingSetSlots`, `detectCoverageAnomaliesForSet`), ותבניות כותר.
    - `bookDisplayLayout.ts` — חוקי תצוגת כרטיסי ספר ודריסות פר-סט (`formatBookDisplayParts`).
    - `multiFieldNormalizers.ts` — מודל שדות מרובים (`titles_json`, `authors_json`, `categories_json`), ניקוי תארים (`cleanRabbinicTitles`), שמירת תואר מועדף (`הרב`/`רבי`), ומניעת כפילות כרך בכותרת.
    - `cabinetCapacity.ts` — חישוב קיבולת מדפים ורוחב נטו בארון (`computeCabinetCapacityMetrics`).
  - `tags.ts` — פרסור וניקוי תגיות (`parseTagsSafe`, שמירת גרשיים כמו `ש"ס`, סינון תו בודד) וסינון תגיות ספציפיות לכרך בעבודה על סט.
  - `formatSize.ts` — נרמול דו-כיווני של פורמט/גודל ספר (`קטן (כיס)`, `בינוני`, `רגיל`, `גדול (פוליו)`).
- **`shared/strings/`**: `dictionary.ts` ו-`engine.ts` — מילון מחרוזות מרכזי מסונכרן דסקטופ/מובייל (נבדק ב-`npm run check:strings`).
- **`shared/aiCsvStatus.ts`** — ניהול סטטוס סקירת AI CSV תלת-מצבי (`unchecked` / `pending` / `checked`).

### ב. שרת Express ומסד נתונים (`server/`)
- **`server/index.ts`** — אתחול השרת, Middleware לסנכרון, ורישום מסודר של הנתיבים:
  - **סדר קריטי ב-Express**: `bookSets.ts` (נתיבי `/api/books/set*`, `/api/books/missing-sets-summary`, `/api/books/bulk-update` וכו') נרשם **לפני** `books.ts` (`/api/books/:barcode`). בדומה לכך ב-`cabinets.ts`, `/api/cabinets/layout/batch` נרשם לפני `/api/cabinets/:id`.
- **`server/db/`**:
  - `adapter.ts` — ממשק DB מאוחד (`better-sqlite3` / `node:sqlite` / `sql.js`).
  - `schema.ts` — יצירת 9 הטבלאות, אינדקסים, ומיגרציות עמודות בטוחות.
  - `startupMigrations.ts` — סריקת נירמול/אתחול בהפעלת השרת.
- **`server/routes/`** (14 מודולים ממוקדים):
  - `healthAndSettings.ts`, `cabinets.ts`, `bookSets.ts`, `books.ts`, `circulation.ts`, `catalogAi.ts`, `labelsAndAdmin.ts`, `normalization.ts`, `csvPatch.ts`, `csvPendingProposals.ts`, `csvPendingProposalsStore.ts`, `sync.ts`, `strings.ts`, `updater.ts`.
- **`server/ai/`**: `geminiService.ts` — סריקת OCR/שדרה (מאגר מפתחות + מודל משני + העשרה), תמיכה ב-Shelf-Set ו-Embeddings (`768d`).
- **`server/auth/`**: `adminAuth.ts` — אסימון מנהל (`x-admin-token`) ו-PIN.
- **`server/pdf/`**: `labelsPdf.ts` — הפקת מדבקות ברקוד Code-128 בתבנית A4 (`pdf-lib`, `fontkit`, `bwip-js`, Arial עברי).
- **`server/search/`**: `torahSearch.ts`, `torahAuthority.ts`, `multiShelfSetOrganizer.ts`.
- **`server/strings/`**: `stringsStore.ts` (טעינת דריסות שפה חמות).
- **`server/sync/`**: `firebaseSync.ts`, `pendingProposalsSync.ts`, `releaseNotes.ts`, `setupBundle.ts`.

### ג. ממשק לקוח (`client/src/`)
- `App.tsx` — מעטפת הניווט הראשית, מצב מנהל, והתראות עדכון; טאב ההגדרות הופרד אל `settings/SettingsTab.tsx`.
- מודולים ותיקיות משנה:
  - **`client/src/components/SearchModule.tsx` + `search/`**: `searchSortUtils.ts`, `SearchFilterSidebar.tsx`, `SearchBulkActionBar.tsx`, `SearchResultsTable.tsx`, `BulkEditModal.tsx`, `QuickAddBookModal.tsx`, `DeleteBookConfirmModal.tsx`.
  - **`client/src/components/CatalogModule.tsx` + `catalog/`**: `catalogTypes.ts`, `useManualCatalog.ts`, `useAiScanAndWebcam.ts`, `useAiReviewQueue.ts`, `CatalogMissingSetsBanner.tsx`, `ManualCatalogTab.tsx`, `AiScanUploadTab.tsx`, `AiReviewQueueTab.tsx`, `AiQueueMonitorBar.tsx`, `AiReviewBanners.tsx`, `QueueImageViewer.tsx`, `SetSyncFieldCheckbox.tsx`, `ShelfSetScanPanel.tsx`, `ShelfSetVolumesEditor.tsx`.
  - **`client/src/components/LocationModal.tsx` + `location/`**: `locationTypes.ts`, `useLocationModal.ts`, `LocationViewBody.tsx`, `LocationEditForm.tsx`, `LocationSetSection.tsx`, `LocationAiReanalyzePanel.tsx`.
  - **`client/src/components/MapEditorModule.tsx` + `map/`**: `mapGeometryUtils.ts`, `MapToolbarAndAddForm.tsx`, `MapCanvasStage.tsx`, `CabinetInspectorPanel.tsx`, `ShelvingReportModal.tsx`.
  - **`client/src/components/settings/`**: `SettingsTab.tsx`, `GeneralSettingsSection.tsx`, `VolumeNotationRulesSection.tsx`, `MaintenanceSettingsSection.tsx`, `SetupTransferPanel.tsx`.
  - רכיבים עצמאיים מרכזיים נוספים: `LibraryMap2D.tsx`, `CirculationModule.tsx`, `LabelsModule.tsx`, `NormalizationCenterPanel.tsx`, `SmartCsvPatchPanel.tsx`, `CsvPatchDiffTable.tsx`, `FirebaseSyncPanel.tsx`, `BookDisplayLayoutEditor.tsx`, `RecycleBinModal.tsx`, `SmartShelfOrganizerModal.tsx`, `SetPatternBuilderModal.tsx`, `BugReportModal.tsx`, `UpdaterPanel.tsx`, `WhatsNewModal.tsx`, `StringsEditorPanel.tsx`, `AiSettingsPanel.tsx`.

### ד. מעטפת Electron ועדכונים (`electron/`, `.github/workflows/`)
- `electron/main.ts`, `electron/preload.ts`, `electron/dataMigration.ts`, `electron/windowsCerts.ts`, `electron/updaterSplash.ts` (+ יישום Splash ב-.NET ב-`electron/updater-splash/`).
- בניית מתקין Windows (`.exe` NSIS) וייצוא שחרור מתבצעים אוטומטית ב-GitHub Actions (`.github/workflows/build-release.yml`, וכן `process-bug-reports.yml`). **אין להריץ `dist:win` או `dist:dir` מקומית על המחשב החלש.**

---

## 3. מבנה מסד הנתונים (`otzar.db` — 9 טבלאות ב-`server/db/schema.ts`)

1. **`cabinets`**:
   - `id` (PK), `code` (UNIQUE), `main_subject`, `shelves_count`, `x`, `y`, `width`, `height`, `rotation`
   - מידות פיזיות: `width_cm`, `depth_cm`, `wall_thickness_cm`, `shelf_thickness_cm`, `height_cm`, `internal_dividers`
   - נעילות וסנכרון: `lock_position`, `lock_dimensions`, `sync_id`, `updated_at`, `deleted_at`
2. **`books`**:
   - `barcode` (PK), `title`, `titles_json`, `set_name`, `sub_series`, `set_global_number`, `coverage_range`
   - `author`, `authors_json`, `volume`, `publisher`, `pub_year`, `edition`, `category`, `categories_json`, `tags`
   - חיפוש ומצב: `normalized_search`, `embedding` (BLOB 768d), `cabinet_id` (FK -> `cabinets.id`), `shelf_number`, `notes`
   - תפעול: `status` (`available` / `borrowed` / `reference_only` / `lost`), `label_printed`, `format_size`, `thickness_mm`, `pages_count`, `barcode_status` (`assigned` / `pending_print`)
   - AI CSV & סנכרון: `ai_csv_status` (`unchecked` / `pending` / `checked`), `ai_csv_checked_at`, `created_at`, `sync_id`, `updated_at`, `deleted_at`
3. **`borrowers`**: `id` (PK), `full_name`, `shiur_group`, `phone`, `notes`, `created_at`, `sync_id`, `updated_at`, `deleted_at`.
4. **`loans`**: `id` (PK), `book_barcode` (FK -> `books.barcode`), `borrower_id` (FK -> `borrowers.id`), `loan_date`, `due_date`, `return_date`, `sync_id`, `updated_at`, `deleted_at`.
5. **`ai_catalog_queue`**:
   - `id` (PK), `image_path`, `extra_images_json`, `default_cabinet_id`, `default_shelf_number`, `source_relay_id`
   - `set_batch_id`, `is_shelf_set`, `spine_extracted_json`, `source_book_barcode`
   - `processing_status` (`pending` / `processing` / `done` / `error`), `processing_started_at`, `extracted_json`, `error_message`
   - `approval_status` (`pending` / `approved` / `rejected`), `deleted_at`, `recycle_expires_at` (סל מחזור ל-30 יום), `created_at`.
6. **`book_images`**: `id` (PK), `book_barcode` (FK), `file_path`, `mime_type`, `source_type`, `queue_id`, `created_at`, `expires_at`, `deleted_at`.
7. **`settings`**: `key` (PK), `value` — הגדרות ספרייה, מפתחות AI (`ai_keys_pool`), הגדרות מצגת/מידות ארונות, תבנית A4, ערכות נושא, סנכרון Firebase, כללי סימון כרכים והתעלמות מחוסרי סטים.
8. **`sync_state`**: `key` (PK), `value` — מצב וסמני סנכרון מול Firestore.
9. **`sync_outbox`**: `id` (PK), `entity_type`, `sync_id`, `operation` (`upsert` / `delete`), `payload_json`, `created_at`, `synced_at`.

---

## 4. קבוצות מסלולי API עיקריות (`server/routes/`)
- **ציבורי / עמדת משתמש רגיל (קיוסק)**:
  - `GET /api/health`, `GET /api/settings`, `GET /api/strings`
  - `GET /api/books`, `GET /api/books/set/:setName`, `POST /api/books/set-query`, `GET /api/books/set-details`, `GET /api/books/missing-sets-summary`, `GET /api/catalog/suggestions`
  - `GET /api/cabinets`, `GET /api/borrowers`, `GET /api/loans`, `GET /api/loans/lookup/:barcode`, `POST /api/loans/checkout`, `POST /api/loans/return`, `PUT /api/loans/:id/extend`
  - `GET /api/admin/status`, `POST /api/admin/login`, `POST /api/admin/logout`
- **מוגן למנהל (`requireAdmin` / כותרת `x-admin-token`)**:
  - **ספרים וסטים**: `POST / PUT / DELETE /api/books*`, `POST /api/books/bulk-update`, `POST /api/books/apply-volume-suggestions`, `POST /api/books/normalize-set-coverage`, `POST /api/books/clean-set-single-volumes`, `POST /api/books/ignore-missing-volume`, `POST /api/books/sync-set-fields`, `POST /api/books/apply-set-pattern`
  - **מפה וארונות**: `POST / PUT / DELETE /api/cabinets*`, `PUT /api/cabinets/layout/batch`, `POST /api/cabinets/:id/duplicate`, `POST /api/cabinets/:id/shelves/action`
  - **AI, סל מחזור ותמונות**: `/api/ai/*`, `/api/ai-queue/*` (כולל `upload-shelf-set`, `batch-apply-set`, `rotate-image`, `send-to-queue`), `/api/recycle-bin/*`, `/api/books/:barcode/images*`
  - **תחזוקה, נירמול ו-CSV Patch**: `/api/maintenance/normalization/*`, `/api/export/books-smart*`, `/api/maintenance/csv-patch/*` (תצוגה מקדימה, החלה סלקטיבית פר-תא, Undo, ותור הצעות `pending`), `GET /api/reports/shelving`, `/api/shelving/*`
  - **מדבקות, שואלים, ייצוא וגיבוי**: `/api/labels/*`, `/api/borrowers*`, `/api/export/books.csv|xlsx`, `/api/backup/*`, `/api/settings*`, `/api/admin/pin`
  - **סנכרון, שפה ועדכונים**: `/api/sync/*` (כולל `setup-bundle/*`, `mobile-qr`, `ai-keys-backup*`), `/api/strings/*`, `/api/updater/*`, `POST /api/bug-report`

---

## 5. מערך בדיקות ופקודות עבודה (`C:\OtzarSefarim`)
- **בדיקות יחידה מהירות** (`npm test` — רצות ב-`tsx --test` ללא נגיעה ב-`otzar.db` האמיתי):
  - `tests/gematriaAndCoverage.test.ts` — גימטריה `1–999` (כולל `800–999`), הגנת מילים בעברית, טווחי סימנים/דפים.
  - `tests/titlesAndFacade.test.ts` — ניקוי תארים ושמירת `הרב`/`רבי`, שדות מרובים, תצוגה, והתאמת ייצוא 100% של `volumeAndCoverage.ts`.
  - `tests/setSortingAndMissing.test.ts` — מיון קנוני, מספור גלובלי וזיהוי חוסרים ואנומליות בסטים.
  - `tests/mapGeometryAndCapacity.test.ts` — גבולות ארונות מסובבים, הצמדה מגנטית, מניעת חפיפות וחישובי קיבולת.
  - `tests/csvPatchAndTags.test.ts` — תגיות עם גרשיים, מפריד ` | `, מיפוי `format_size`, ו-`previewCsvPatch` מול DB זמני מבודד.
- **פקודות חובה לאימות שינויים**:
  - הרצת בדיקות יחידה: `npm test`
  - בניית Frontend + בדיקת טיפוסי TypeScript: `npm run build`
  - בדיקת קבצי Electron (ללא אריזת מתקין כבדה): `npm run build:electron`
  - בדיקת תאימות מילון Desktop/Mobile: `npm run check:strings`
  - בדיקת טיפוסים במובייל (`C:\OtzarSefarimMobile`): `npx tsc --noEmit`
  - הרצת פיתוח מקומית: `npm run dev` או `npm run electron:dev`
- **בנייה והפצה**: מתבצעות **בלבד** דרך GitHub Actions בדחיפת גרסה/Tag — אין להריץ `dist:win` או `dist:dir` מקומית.
