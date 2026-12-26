import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  GitMerge,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Tag,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import {
  categoryLookupKey,
  normalizeCategoryQuotes,
  slugifyCategoryId,
  type CategoryAliasRule,
  type CategoryTaxonomyConfig,
} from "../../../../shared/torah/categoryTaxonomy.ts";
import {
  setCategoryTaxonomyCache,
  useCategoryTaxonomy,
} from "../../lib/useCategoryTaxonomy.ts";

interface CategoryTaxonomyPanelProps {
  onCatalogUpdated: () => Promise<void>;
  onOpenBookByBarcode?: (barcode: string, edit?: boolean) => void;
  catalogBookRevision?: number;
}

interface CleanupDiffRow {
  barcode: string;
  title: string;
  author?: string;
  setName?: string;
  subSeries?: string;
  beforeCategory: string;
  beforeCategories: string[];
  afterCategory: string;
  afterCategories: string[];
  tagsToAdd: string[];
  unrecognized: string[];
  reviewItems: Array<{ raw: string; note: string }>;
  changed: boolean;
}

interface CleanupPreviewDto {
  totalBooks: number;
  changedBooks: number;
  unchangedBooks: number;
  tagsAddedBooks: number;
  totalTagsAdded: number;
  unrecognizedBooks: number;
  reviewBooks: number;
  unrecognizedSummary: Array<{ value: string; count: number }>;
  diffs: CleanupDiffRow[];
  reviewDiffs: CleanupDiffRow[];
}

interface LegacyEmunaPreviewItem {
  id: string;
  title: string;
  raw_text: string;
  legacy_shelf: string;
  currentCategory: string;
  suggestedTargets: string[];
  matchedKeywords: string[];
  preserveTag: string | null;
}

interface LegacyEmunaPreviewDto {
  mode: "auto" | "emuna" | "musar" | "both";
  totalEmunaMusar: number;
  bioCount: number;
  countsBySuggestion: Record<string, number>;
  items: LegacyEmunaPreviewItem[];
}

type PanelTab = "editor" | "cleanup" | "legacy";

export const CategoryTaxonomyPanel: React.FC<CategoryTaxonomyPanelProps> = ({
  onCatalogUpdated,
  onOpenBookByBarcode,
  catalogBookRevision = 0,
}) => {
  const { taxonomy: serverTaxonomy, counts, refresh } = useCategoryTaxonomy();
  const [activeTab, setActiveTab] = useState<PanelTab>("editor");
  const [draft, setDraft] = useState<CategoryTaxonomyConfig>(serverTaxonomy);
  const [dirty, setDirty] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add category form
  const [newCatName, setNewCatName] = useState("");
  const [newCatDesc, setNewCatDesc] = useState("");

  // Rename state
  const [renamingName, setRenamingName] = useState<string | null>(null);
  const [renameTargetText, setRenameTargetText] = useState("");
  const [renameUpdateBooks, setRenameUpdateBooks] = useState(true);

  // Merge/delete state
  const [mergeSourceName, setMergeSourceName] = useState<string | null>(null);
  const [mergeTargetName, setMergeTargetName] = useState("");
  const [mergeKeepAlias, setMergeKeepAlias] = useState(true);
  const [mergeKeepTag, setMergeKeepTag] = useState(true);

  // Expand aliases for a category
  const [expandedCatId, setExpandedCatId] = useState<string | null>(null);
  const [newAliasFrom, setNewAliasFrom] = useState("");
  const [newAliasPreserveTag, setNewAliasPreserveTag] = useState(true);

  // Dry-run cleanup state
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreviewDto | null>(null);
  const [cleanupFilter, setCleanupFilter] = useState<"changed" | "review">("changed");
  const [cleanupSearch, setCleanupSearch] = useState("");
  const [confirmApplyCleanup, setConfirmApplyCleanup] = useState(false);
  const [barcodeOverrides, setBarcodeOverrides] = useState<
    Record<string, { categories: string[]; extraTags?: string[] }>
  >({});
  const lastCatalogRevisionRef = useRef(catalogBookRevision);

  // Legacy emuna/musar state
  const [legacyMode, setLegacyMode] = useState<"auto" | "emuna" | "musar" | "both">("auto");
  const [legacyPreview, setLegacyPreview] = useState<LegacyEmunaPreviewDto | null>(null);
  const [legacyOverrides, setLegacyOverrides] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!dirty) {
      setDraft(serverTaxonomy);
    }
  }, [serverTaxonomy, dirty]);

  const orderedCats = useMemo(
    () => [...draft.categories].sort((a, b) => a.order - b.order),
    [draft.categories]
  );

  const clearFeedback = () => {
    setNotice(null);
    setErrorMsg(null);
  };

  // --- CRUD Handlers ---
  const handleAddCategory = () => {
    clearFeedback();
    const name = normalizeCategoryQuotes(newCatName);
    if (!name) return;
    if (draft.categories.some((c) => categoryLookupKey(c.name) === categoryLookupKey(name))) {
      setErrorMsg("קטגוריה בשם זה כבר קיימת ברשימה");
      return;
    }
    const nextOrder = draft.categories.length + 1;
    setDraft({
      ...draft,
      categories: [
        ...draft.categories,
        {
          id: slugifyCategoryId(name, draft.categories.length),
          name,
          order: nextOrder,
          ...(newCatDesc.trim() ? { description: newCatDesc.trim() } : {}),
        },
      ],
    });
    setNewCatName("");
    setNewCatDesc("");
    setDirty(true);
  };

  const handleMoveCategory = (idx: number, delta: -1 | 1) => {
    const swapIdx = idx + delta;
    if (swapIdx < 0 || swapIdx >= orderedCats.length) return;
    const next = [...orderedCats];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    setDraft({
      ...draft,
      categories: next.map((c, i) => ({ ...c, order: i + 1 })),
    });
    setDirty(true);
  };

  const handleDescChange = (id: string, description: string) => {
    setDraft({
      ...draft,
      categories: draft.categories.map((c) => (c.id === id ? { ...c, description } : c)),
    });
    setDirty(true);
  };

  const handleSaveDraft = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/taxonomy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taxonomy: draft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שמירה נכשלה");
      setDraft(data.taxonomy);
      setCategoryTaxonomyCache(data.taxonomy, data.counts);
      setDirty(false);
      setNotice("טקסונומיית הקטגוריות נשמרה וסונכרנה לענן בהצלחה.");
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "שמירת קטגוריות נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const handleResetDefaults = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/taxonomy/reset-defaults", {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "איפוס נכשל");
      setDraft(data.taxonomy);
      setCategoryTaxonomyCache(data.taxonomy, data.counts);
      setDirty(false);
      setNotice("הרשימה אופסה לברירת המחדל (19 קטגוריות + כינויים). ספרי המאגר לא שונו.");
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "איפוס נכשל");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRename = async () => {
    if (!renamingName) return;
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/taxonomy/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oldName: renamingName,
          newName: renameTargetText,
          updateBooks: renameUpdateBooks,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שינוי שם נכשל");
      setDraft(data.taxonomy);
      setCategoryTaxonomyCache(data.taxonomy, data.counts);
      setDirty(false);
      setRenamingName(null);
      setRenameTargetText("");
      setNotice(
        data.updatedBooks > 0
          ? `הקטגוריה עודכנה ו-${data.updatedBooks} ספרים סודרו אוטומטית (נוצר גיבוי).`
          : "שם הקטגוריה עודכן ברשימה התקנית."
      );
      if (data.updatedBooks > 0) await onCatalogUpdated();
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "שינוי שם נכשל");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmMergeDelete = async () => {
    if (!mergeSourceName || !mergeTargetName) return;
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/taxonomy/merge-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceName: mergeSourceName,
          targetName: mergeTargetName,
          preserveSourceAsAlias: mergeKeepAlias,
          preserveSourceAsTag: mergeKeepTag,
          updateBooks: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "מיזוג נכשל");
      setDraft(data.taxonomy);
      setCategoryTaxonomyCache(data.taxonomy, data.counts);
      setDirty(false);
      setMergeSourceName(null);
      setMergeTargetName("");
      setNotice(
        `הקטגוריה מוזגה ל-${mergeTargetName} והוסרה מהרשימה (${data.updatedBooks} ספרים עודכנו, נוצר גיבוי).`
      );
      if (data.updatedBooks > 0) await onCatalogUpdated();
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "מיזוג נכשל");
    } finally {
      setBusy(false);
    }
  };

  const handleAddAliasToCategory = (catName: string) => {
    clearFeedback();
    const from = normalizeCategoryQuotes(newAliasFrom);
    if (!from) return;
    if (categoryLookupKey(from) === categoryLookupKey(catName)) {
      setErrorMsg("אי אפשר להוסיף שם זהה לקטגוריה עצמה");
      return;
    }
    const existingIdx = draft.aliases.findIndex(
      (al) => categoryLookupKey(al.from) === categoryLookupKey(from)
    );
    const rule: CategoryAliasRule = {
      from,
      targets: [catName],
      preserveAsTag: newAliasPreserveTag,
    };
    const nextAliases = [...draft.aliases];
    if (existingIdx >= 0) nextAliases[existingIdx] = rule;
    else nextAliases.push(rule);
    setDraft({ ...draft, aliases: nextAliases });
    setNewAliasFrom("");
    setDirty(true);
  };

  const handleRemoveAlias = (fromKey: string) => {
    setDraft({
      ...draft,
      aliases: draft.aliases.filter((al) => categoryLookupKey(al.from) !== fromKey),
    });
    setDirty(true);
  };

  const handleToggleAliasTag = (fromKey: string) => {
    setDraft({
      ...draft,
      aliases: draft.aliases.map((al) =>
        categoryLookupKey(al.from) === fromKey
          ? { ...al, preserveAsTag: !al.preserveAsTag }
          : al
      ),
    });
    setDirty(true);
  };

  // --- Dry-Run Cleanup Handlers ---
  const handleScanCleanup = async () => {
    clearFeedback();
    setConfirmApplyCleanup(false);
    setBarcodeOverrides({});
    setBusy(true);
    try {
      const res = await fetch("/api/categories/cleanup/preview");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "סריקה נכשלה");
      setCleanupPreview(data);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "סריקת המאגר נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const refreshCleanupPreviewSilently = useCallback(async () => {
    try {
      const res = await fetch("/api/categories/cleanup/preview");
      if (!res.ok) return;
      const data = await res.json();
      setCleanupPreview(data);
      void refresh();
    } catch {
      // Keep current preview intact on transient refresh error
    }
  }, [refresh]);

  useEffect(() => {
    if (catalogBookRevision === lastCatalogRevisionRef.current) return;
    lastCatalogRevisionRef.current = catalogBookRevision;
    if (cleanupPreview) {
      void refreshCleanupPreviewSilently();
    }
  }, [catalogBookRevision, cleanupPreview, refreshCleanupPreviewSilently]);

  const handleApplyCleanup = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/cleanup/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcodeOverrides }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "החלה נכשלה");
      setConfirmApplyCleanup(false);
      setNotice(
        `הניקוי הוחל בהצלחה: ${data.updatedBooks} ספרים עודכנו, ${data.tagsAddedTotal} תגיות שומרו. נוצר גיבוי אוטומטי (${String(data.backupPath || "").split(/[\\/]/).pop()}).`
      );
      if (data.counts) setCategoryTaxonomyCache(serverTaxonomy, data.counts);
      await refresh();
      await onCatalogUpdated();
      await handleScanCleanup();
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "החלת הניקוי נכשלה");
    } finally {
      setBusy(false);
    }
  };

  // --- Legacy Emuna/Musar Handlers ---
  const handleScanLegacy = async (mode = legacyMode) => {
    clearFeedback();
    setLegacyOverrides({});
    setBusy(true);
    try {
      const res = await fetch(
        `/api/categories/legacy-emuna/preview?mode=${encodeURIComponent(mode)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "טעינת שורות הייבוא נכשלה");
      setLegacyPreview(data);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "טעינה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyLegacy = async () => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/categories/legacy-emuna/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: legacyMode, itemOverrides: legacyOverrides }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "עדכון הייבוא נכשל");
      setNotice(`עודכנו ${data.updatedItems} שורות ממתינות בייבוא הישן (נוצר גיבוי אוטומטי).`);
      await handleScanLegacy(legacyMode);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "עדכון הייבוא נכשל");
    } finally {
      setBusy(false);
    }
  };

  const filteredCleanupRows = useMemo(() => {
    if (!cleanupPreview) return [];
    const base =
      cleanupFilter === "review" ? cleanupPreview.reviewDiffs : cleanupPreview.diffs;
    const q = cleanupSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        (r.author || "").toLowerCase().includes(q) ||
        (r.setName || "").toLowerCase().includes(q) ||
        (r.subSeries || "").toLowerCase().includes(q) ||
        r.beforeCategories.some((c) => c.toLowerCase().includes(q)) ||
        r.afterCategories.some((c) => c.toLowerCase().includes(q))
    );
  }, [cleanupPreview, cleanupFilter, cleanupSearch]);

  return (
    <section
      dir="rtl"
      className="rounded-xl border border-[var(--otzar-border)] bg-[var(--otzar-surface)] p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Tag className="w-5 h-5 text-[var(--otzar-accent)]" />
            <span>ניהול ואיחוד קטגוריות</span>
          </h2>
          <p className="text-xs text-[var(--otzar-text-muted)] mt-0.5">
            רשימת קטגוריות תקנית ניתנת לעריכה (מסונכרנת לענן), מיפוי כינויים אוטומטי ושימור תתי-נושאים בתגיות — ללא שינוי אוטומטי שקט של המאגר.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab("editor")}
            className={`px-2.5 py-1.5 rounded-md cursor-pointer ${
              activeTab === "editor"
                ? "bg-[var(--otzar-accent)] text-white"
                : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
            }`}
          >
            עורך קטגוריות ({orderedCats.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("cleanup")}
            className={`px-2.5 py-1.5 rounded-md cursor-pointer ${
              activeTab === "cleanup"
                ? "bg-[var(--otzar-accent)] text-white"
                : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
            }`}
          >
            סריקה וניקוי המאגר
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("legacy")}
            className={`px-2.5 py-1.5 rounded-md cursor-pointer ${
              activeTab === "legacy"
                ? "bg-[var(--otzar-accent)] text-white"
                : "text-[var(--otzar-text-muted)] hover:bg-[var(--otzar-surface-alt)]"
            }`}
          >
            אמונה ומוסר (ייבוא)
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-2.5 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-2.5 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: CRUD EDITOR */}
      {activeTab === "editor" && (
        <div className="space-y-3">
          {/* Add new canonical category */}
          <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
            <label className="space-y-1 flex-1 min-w-[180px]">
              <span className="block text-[11px] font-semibold text-[var(--otzar-text-muted)]">
                הוספת קטגוריה תקנית חדשה
              </span>
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="למשל: דקדוק ולשון"
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-sm"
              />
            </label>
            <label className="space-y-1 flex-[2] min-w-[200px]">
              <span className="block text-[11px] font-semibold text-[var(--otzar-text-muted)]">
                תיאור קצר (אופציונלי)
              </span>
              <input
                type="text"
                value={newCatDesc}
                onChange={(e) => setNewCatDesc(e.target.value)}
                placeholder="הסבר קצר על התחום"
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-sm"
              />
            </label>
            <button
              type="button"
              disabled={busy || !newCatName.trim()}
              onClick={handleAddCategory}
              className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              הוסף
            </button>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[var(--otzar-text-muted)] tabular-nums">
              {orderedCats.length} קטגוריות תקניות · {draft.aliases.length} כללי כינוי/איחוד
              {dirty && <span className="mr-2 text-amber-600 font-semibold">· יש שינויים שלא נשמרו</span>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleResetDefaults}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs font-medium inline-flex items-center gap-1 hover:bg-[var(--otzar-surface-alt)] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                ברירת מחדל (19)
              </button>
              <button
                type="button"
                disabled={busy || !dirty}
                onClick={handleSaveDraft}
                className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                שמור וסנכרן
              </button>
            </div>
          </div>

          {/* Categories List */}
          <div className="space-y-2 max-h-[480px] overflow-y-auto pl-1">
            {orderedCats.map((cat, idx) => {
              const catKey = categoryLookupKey(cat.name);
              const catAliases = draft.aliases.filter((al) =>
                al.targets.some((t) => categoryLookupKey(t) === catKey)
              );
              const isExpanded = expandedCatId === cat.id;
              const bookCount = counts[cat.name] || 0;

              return (
                <div
                  key={cat.id}
                  className="rounded-xl border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] p-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[11px] font-bold text-[var(--otzar-text-muted)] w-5 text-center tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm">{cat.name}</span>
                          <span className="text-[11px] text-[var(--otzar-text-muted)] tabular-nums">
                            ({bookCount} ספרים · {catAliases.length} כינויים)
                          </span>
                        </div>
                        <input
                          type="text"
                          value={cat.description || ""}
                          onChange={(e) => handleDescChange(cat.id, e.target.value)}
                          placeholder="תיאור קצר..."
                          className="w-full max-w-md mt-0.5 text-[11px] text-[var(--otzar-text-muted)] bg-transparent border-b border-transparent focus:border-[var(--otzar-border-muted)] outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveCategory(idx, -1)}
                        title="הזז למעלה"
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedCats.length - 1}
                        onClick={() => handleMoveCategory(idx, 1)}
                        title="הזז למטה"
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedCatId(isExpanded ? null : cat.id);
                          setNewAliasFrom("");
                        }}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] text-[11px] font-semibold hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      >
                        כינויים ({catAliases.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingName(cat.name);
                          setRenameTargetText(cat.name);
                          setMergeSourceName(null);
                        }}
                        title="שנה שם"
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] hover:bg-[var(--otzar-surface-alt)] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={orderedCats.length <= 1}
                        onClick={() => {
                          setMergeSourceName(cat.name);
                          const firstOther = orderedCats.find((c) => c.name !== cat.name);
                          setMergeTargetName(firstOther?.name || "");
                          setRenamingName(null);
                        }}
                        title="מזג ומחק"
                        className="p-1.5 rounded border border-[var(--otzar-border-muted)] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Inline Rename Box */}
                  {renamingName === cat.name && (
                    <div className="p-2.5 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] flex flex-wrap items-center gap-2 text-xs">
                      <input
                        type="text"
                        value={renameTargetText}
                        onChange={(e) => setRenameTargetText(e.target.value)}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] flex-1 min-w-[160px]"
                      />
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={renameUpdateBooks}
                          onChange={(e) => setRenameUpdateBooks(e.target.checked)}
                        />
                        <span>עדכן מיד גם ספרים קיימים</span>
                      </label>
                      <button
                        type="button"
                        disabled={busy || !renameTargetText.trim()}
                        onClick={handleConfirmRename}
                        className="px-2.5 py-1 rounded bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        אשר שינוי
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingName(null)}
                        className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
                      >
                        ביטול
                      </button>
                    </div>
                  )}

                  {/* Inline Merge/Delete Box */}
                  {mergeSourceName === cat.name && (
                    <div className="p-2.5 rounded-lg bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900 space-y-2 text-xs">
                      <div className="font-semibold text-red-800 dark:text-red-300 flex items-center gap-1">
                        <GitMerge className="w-3.5 h-3.5" />
                        מיזוג ומחיקת &quot;{cat.name}&quot; לתוך קטגוריה קיימת (כדי שאף ספר לא יישאר ללא קטגוריה):
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={mergeTargetName}
                          onChange={(e) => setMergeTargetName(e.target.value)}
                          className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                        >
                          {orderedCats
                            .filter((c) => c.name !== cat.name)
                            .map((c) => (
                              <option key={c.id} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mergeKeepAlias}
                            onChange={(e) => setMergeKeepAlias(e.target.checked)}
                          />
                          <span>שמור ככינוי</span>
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mergeKeepTag}
                            onChange={(e) => setMergeKeepTag(e.target.checked)}
                          />
                          <span>שמור כתגית בספרים</span>
                        </label>
                        <button
                          type="button"
                          disabled={busy || !mergeTargetName}
                          onClick={handleConfirmMergeDelete}
                          className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          מזג ומחק
                        </button>
                        <button
                          type="button"
                          onClick={() => setMergeSourceName(null)}
                          className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] cursor-pointer"
                        >
                          ביטול
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Expanded Aliases Editor */}
                  {isExpanded && (
                    <div className="p-2.5 rounded-lg bg-[var(--otzar-surface-alt)] border border-[var(--otzar-border-muted)] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={newAliasFrom}
                          onChange={(e) => setNewAliasFrom(e.target.value)}
                          placeholder="הוסף כינוי / וריאציה ישנה..."
                          className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] flex-1 min-w-[160px]"
                        />
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newAliasPreserveTag}
                            onChange={(e) => setNewAliasPreserveTag(e.target.checked)}
                          />
                          <span>שמור כתגית</span>
                        </label>
                        <button
                          type="button"
                          disabled={!newAliasFrom.trim()}
                          onClick={() => handleAddAliasToCategory(cat.name)}
                          className="px-2.5 py-1 rounded bg-[var(--otzar-accent)] text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          הוסף כינוי
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                        {catAliases.length === 0 ? (
                          <span className="text-[var(--otzar-text-muted)]">אין כינויים מוגדרים עדיין</span>
                        ) : (
                          catAliases.map((al) => {
                            const ak = categoryLookupKey(al.from);
                            return (
                              <div
                                key={ak}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]"
                              >
                                <span>{al.from}</span>
                                {al.targets.length > 1 && (
                                  <span className="text-[10px] text-[var(--otzar-text-muted)]">
                                    → [{al.targets.join(", ")}]
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleToggleAliasTag(ak)}
                                  title={al.preserveAsTag ? "נשמר כתגית (לחץ לשינוי)" : "לא נשמר כתגית (לחץ לשינוי)"}
                                  className={`text-[10px] px-1 rounded cursor-pointer ${
                                    al.preserveAsTag
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                                      : "bg-slate-100 text-slate-500 dark:bg-slate-800"
                                  }`}
                                >
                                  {al.preserveAsTag ? "+תגית" : "ללא"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAlias(ak)}
                                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                                  title="הסר כינוי"
                                >
                                  ×
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: DRY-RUN CLEANUP */}
      {activeTab === "cleanup" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
            <div className="text-xs text-[var(--otzar-text-muted)]">
              סריקה בטוחה לקריאה בלבד (Dry-Run) שמחשבת מה ישתנה בכל ספר לפי הכללים השמורים. לא מתבצע שום שינוי במאגר עד לחיצה מפורשת על אישור והחלה.
            </div>
            <button
              type="button"
              disabled={busy || dirty}
              onClick={handleScanCleanup}
              className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--otzar-accent-hover)] cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              סרוק והצג השוואה
            </button>
          </div>
          {dirty && (
            <div className="text-xs text-amber-700 dark:text-amber-300">
              יש שינויים שלא נשמרו בעורך הקטגוריות — שמור אותם לפני הסריקה.
            </div>
          )}

          {cleanupPreview && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  <div className="text-lg font-bold text-[var(--otzar-accent)] tabular-nums">
                    {cleanupPreview.changedBooks}
                  </div>
                  <div className="text-[11px] text-[var(--otzar-text-muted)]">ספרים ישתנו</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  <div className="text-lg font-bold tabular-nums">{cleanupPreview.unchangedBooks}</div>
                  <div className="text-[11px] text-[var(--otzar-text-muted)]">ללא שינוי</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  <div className="text-lg font-bold text-emerald-600 tabular-nums">
                    {cleanupPreview.totalTagsAdded}
                  </div>
                  <div className="text-[11px] text-[var(--otzar-text-muted)]">
                    תגיות ישומרו ({cleanupPreview.tagsAddedBooks} ספרים)
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                  <div className="text-lg font-bold text-amber-600 tabular-nums">
                    {cleanupPreview.reviewBooks}
                  </div>
                  <div className="text-[11px] text-[var(--otzar-text-muted)]">
                    לבדיקה ידנית ({cleanupPreview.unrecognizedBooks} לא זוהו)
                  </div>
                </div>
              </div>

              {cleanupPreview.unrecognizedSummary.length > 0 && (
                <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-xs space-y-1">
                  <div className="font-semibold text-amber-900 dark:text-amber-200">
                    ערכים שטרם מופו בטקסונומיה (לא ישונו אוטומטית עד שתמפה או תדרוס ידנית):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {cleanupPreview.unrecognizedSummary.map((u) => (
                      <span
                        key={u.value}
                        className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-300 tabular-nums"
                      >
                        {u.value} ({u.count})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setCleanupFilter("changed")}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      cleanupFilter === "changed"
                        ? "bg-[var(--otzar-accent)] text-white border-[var(--otzar-accent)]"
                        : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)]"
                    }`}
                  >
                    ישתנו ({cleanupPreview.changedBooks})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCleanupFilter("review")}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      cleanupFilter === "review"
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-[var(--otzar-bg)] border-[var(--otzar-border-muted)]"
                    }`}
                  >
                    לבדיקה ידנית ({cleanupPreview.reviewBooks})
                  </button>
                </div>
                <input
                  type="text"
                  value={cleanupSearch}
                  onChange={(e) => setCleanupSearch(e.target.value)}
                  placeholder="חפש ספר / ברקוד / קטגוריה..."
                  className="px-2.5 py-1 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)] text-xs min-w-[200px]"
                />
              </div>

              <div className="overflow-x-auto max-h-80 overflow-y-auto rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[var(--otzar-surface-alt)] sticky top-0 border-b border-[var(--otzar-border-muted)]">
                    <tr>
                      <th className="p-2 font-semibold">ספר</th>
                      <th className="p-2 font-semibold">לפני</th>
                      <th className="p-2 font-semibold">אחרי</th>
                      <th className="p-2 font-semibold">תגיות יתווספו</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                    {filteredCleanupRows.slice(0, 200).map((row) => {
                      const ov = barcodeOverrides[row.barcode];
                      const activeAfter = ov?.categories ?? row.afterCategories;
                      return (
                        <tr key={row.barcode} className="align-top">
                          <td className="p-2">
                            {(() => {
                              const setSub = [row.setName, row.subSeries]
                                .map((v) => String(v || "").trim())
                                .filter(Boolean)
                                .filter((v, idx, arr) => arr.indexOf(v) === idx)
                                .join(" / ");
                              const metaLine = [String(row.author || "").trim(), setSub]
                                .filter(Boolean)
                                .join(" · ");
                              return (
                                <div className="space-y-0.5">
                                  {onOpenBookByBarcode ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenBookByBarcode(row.barcode, false)}
                                      title="פתח פרטי ספר"
                                      className="font-semibold text-right text-[var(--otzar-text)] hover:text-[var(--otzar-accent)] hover:underline cursor-pointer transition-colors"
                                    >
                                      {row.title}
                                    </button>
                                  ) : (
                                    <div className="font-semibold">{row.title}</div>
                                  )}
                                  {metaLine && (
                                    <div className="text-[10px] text-[var(--otzar-text-muted)] leading-snug">
                                      {metaLine}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2 text-[10px] text-[var(--otzar-text-muted)]">
                                    {onOpenBookByBarcode ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenBookByBarcode(row.barcode, false)}
                                        title="פתח פרטי ספר"
                                        className="tabular-nums hover:text-[var(--otzar-accent)] hover:underline cursor-pointer"
                                      >
                                        {row.barcode}
                                      </button>
                                    ) : (
                                      <span className="tabular-nums">{row.barcode}</span>
                                    )}
                                    {onOpenBookByBarcode && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenBookByBarcode(row.barcode, false)}
                                        title="פתח פרטי ספר"
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[var(--otzar-text)] hover:border-[var(--otzar-accent)] hover:text-[var(--otzar-accent)] cursor-pointer transition-colors"
                                      >
                                        <Eye className="w-3 h-3" />
                                        <span>פתח</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                          </td>
                          <td className="p-2 text-[var(--otzar-text-muted)]">
                            {row.beforeCategories.join(" / ") || row.beforeCategory || "—"}
                          </td>
                          <td className="p-2 space-y-1">
                            <div className="font-semibold text-[var(--otzar-text)]">
                              {activeAfter.join(" / ")}
                            </div>
                            {row.reviewItems.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[10px] text-amber-700 dark:text-amber-300">
                                  {row.reviewItems.map((rv) => rv.note).join(" · ")}
                                </div>
                                <select
                                  value={activeAfter[0] || ""}
                                  onChange={(e) =>
                                    setBarcodeOverrides((prev) => ({
                                      ...prev,
                                      [row.barcode]: {
                                        categories: [e.target.value],
                                        extraTags: row.tagsToAdd,
                                      },
                                    }))
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[11px]"
                                >
                                  {orderedCats.map((c) => (
                                    <option key={c.id} value={c.name}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>
                          <td className="p-2 text-emerald-700 dark:text-emerald-300">
                            {row.tagsToAdd.length > 0 ? `+ ${row.tagsToAdd.join(", ")}` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filteredCleanupRows.length > 200 && (
                  <div className="p-2 text-[11px] text-center text-[var(--otzar-text-muted)]">
                    מוצגים 200 מתוך {filteredCleanupRows.length} ספרים (השתמש בחיפוש לסינון).
                  </div>
                )}
              </div>

              {cleanupPreview.changedBooks > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-orange-200 bg-[var(--otzar-surface-alt)]">
                  <span className="text-xs text-[var(--otzar-text-muted)]">
                    לפני ההחלה ייווצר אוטומטית גיבוי SQLite מקומי (pre-category-cleanup), יעודכנו normalized_search, sync_outbox ותור רענון embeddings.
                  </span>
                  {!confirmApplyCleanup ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmApplyCleanup(true)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold cursor-pointer"
                    >
                      צור גיבוי והחל ניקוי ({cleanupPreview.changedBooks})
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleApplyCleanup}
                        className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1"
                      >
                        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        אישור סופי — בצע גיבוי והחל
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmApplyCleanup(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-[var(--otzar-border-muted)] text-xs cursor-pointer"
                      >
                        ביטול
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: LEGACY EMUNA/MUSAR CLASSIFIER */}
      {activeTab === "legacy" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold">שיטת סיווג ל-&quot;אמונה ומוסר&quot;:</span>
              <select
                value={legacyMode}
                onChange={(e) => {
                  const next = e.target.value as "auto" | "emuna" | "musar" | "both";
                  setLegacyMode(next);
                  if (legacyPreview) void handleScanLegacy(next);
                }}
                className="px-2 py-1 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)]"
              >
                <option value="auto">אוטומטי לפי מילות מפתח</option>
                <option value="emuna">הכל → אמונה ומחשבה</option>
                <option value="musar">הכל → מוסר ומידות</option>
                <option value="both">שניהם (אמונה ומחשבה ראשי + מוסר ומידות תגית)</option>
              </select>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleScanLegacy(legacyMode)}
              className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              סרוק שורות ממתינות
            </button>
          </div>

          {legacyPreview && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)] tabular-nums">
                  אמונה ומוסר: <b>{legacyPreview.totalEmunaMusar}</b>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)] tabular-nums">
                  ביוגרפיה ואישים: <b>{legacyPreview.bioCount}</b>
                </span>
                {Object.entries(legacyPreview.countsBySuggestion).map(([k, n]) => (
                  <span
                    key={k}
                    className="px-2.5 py-1 rounded-lg bg-[var(--otzar-bg)] border border-[var(--otzar-border-muted)] tabular-nums"
                  >
                    {k}: <b>{n}</b>
                  </span>
                ))}
              </div>

              <div className="overflow-x-auto max-h-72 overflow-y-auto rounded-lg border border-[var(--otzar-border-muted)] bg-[var(--otzar-bg)]">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[var(--otzar-surface-alt)] sticky top-0 border-b border-[var(--otzar-border-muted)]">
                    <tr>
                      <th className="p-2 font-semibold">שורה / כותר</th>
                      <th className="p-2 font-semibold">קיים</th>
                      <th className="p-2 font-semibold">הצעה</th>
                      <th className="p-2 font-semibold">מילות מפתח</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--otzar-border-muted)]">
                    {legacyPreview.items.slice(0, 120).map((it) => (
                      <tr key={it.id}>
                        <td className="p-2">
                          <div className="font-semibold">{it.title || it.raw_text}</div>
                          <div className="text-[10px] text-[var(--otzar-text-muted)]">
                            {it.id} · {it.legacy_shelf}
                          </div>
                        </td>
                        <td className="p-2 text-[var(--otzar-text-muted)]">{it.currentCategory}</td>
                        <td className="p-2">
                          <select
                            value={legacyOverrides[it.id] || it.suggestedTargets[0] || ""}
                            onChange={(e) =>
                              setLegacyOverrides((prev) => ({
                                ...prev,
                                [it.id]: e.target.value,
                              }))
                            }
                            className="px-1.5 py-0.5 rounded border border-[var(--otzar-border-muted)] bg-[var(--otzar-surface-alt)] text-[11px]"
                          >
                            {orderedCats.map((c) => (
                              <option key={c.id} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2 text-[11px] text-[var(--otzar-text-muted)]">
                          {it.matchedKeywords.join(", ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {legacyPreview.items.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleApplyLegacy}
                    className="px-3 py-1.5 rounded-lg bg-[var(--otzar-accent)] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    צור גיבוי והחל על {legacyPreview.items.length} שורות ממתינות
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
