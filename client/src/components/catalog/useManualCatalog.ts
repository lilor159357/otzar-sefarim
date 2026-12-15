import { useEffect, useRef, useState } from "react";
import type { CabinetRow } from "../../types.ts";
import type { StringsTranslateFn } from "../../../../shared/strings/engine.ts";
import { filterSharedSetTags, joinTagsDisplay, parseTagsSafe } from "../../../../shared/torah/tags.ts";
import {
  deriveTitleFromSetTemplate,
  joinAuthorsDisplay,
  normalizeAuthorsList,
  normalizeCategoriesList,
  normalizeTitlesList,
  parseGlobalNumberRangeInput,
  suggestNextVolume,
} from "../../lib/torahUtils.ts";

interface UseManualCatalogParams {
  cabinets: CabinetRow[];
  nextBarcode: string;
  barcodePrefix: string;
  onReload: () => Promise<void>;
  t: StringsTranslateFn;
}

export function useManualCatalog({
  cabinets,
  nextBarcode,
  barcodePrefix,
  onReload,
  t,
}: UseManualCatalogParams) {
  const [subSeries, setSubSeries] = useState("");
  const [setGlobalNumber, setSetGlobalNumber] = useState("");
  const [coverageRange, setCoverageRange] = useState("");
  const [titles, setTitles] = useState<string[]>([""]);
  const [title, setTitle] = useState("");
  const [setName, setSetName] = useState("");
  const [authors, setAuthors] = useState<string[]>([""]);
  const [volume, setVolume] = useState("");
  const [nextVolSuggestion, setNextVolSuggestion] = useState("");
  const [publisher, setPublisher] = useState("");
  const [pubYear, setPubYear] = useState("");
  const [edition, setEdition] = useState("");
  const [categories, setCategories] = useState<string[]>(["הלכה"]);
  const [category, setCategory] = useState("הלכה");
  const [tagsText, setTagsText] = useState("");
  const [formatSize, setFormatSize] = useState("");
  const [thicknessMm, setThicknessMm] = useState("");
  const [pagesCount, setPagesCount] = useState("");
  const [cabinetId, setCabinetId] = useState<string>(() => (cabinets[0] ? String(cabinets[0].id) : ""));
  const [shelfNumber, setShelfNumber] = useState<number>(1);
  const [status, setStatus] = useState<"available" | "reference_only">("available");
  const [notes, setNotes] = useState("");
  const [copiesCount, setCopiesCount] = useState<number>(1);
  const [savingManual, setSavingManual] = useState(false);
  const [manualNotice, setManualNotice] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [includeLocationInManualPull, setIncludeLocationInManualPull] = useState(false);
  const [manualExistingSet, setManualExistingSet] = useState<any | null>(null);

  const titleRef = useRef<HTMLInputElement>(null);
  const volumeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!cabinetId && cabinets[0]) setCabinetId(String(cabinets[0].id));
  }, [cabinets]);

  useEffect(() => {
    const q = setName.trim();
    if (!q) {
      setManualExistingSet(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/books/set-details?setName=" + encodeURIComponent(q));
        if (!res.ok) return;
        const data = await res.json();
        if (data.found && data.details) {
          setManualExistingSet(data.details);
        } else {
          setManualExistingSet(null);
        }
      } catch {
        setManualExistingSet(null);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [setName]);

  const handlePullSetDetailsInManual = (d: any) => {
    if (!d) return;
    {
      const pulled = Array.isArray(d.authors) && d.authors.length > 0 ? normalizeAuthorsList(d.authors) : (d.author ? [String(d.author)] : []);
      if (pulled.length > 0) setAuthors(pulled);
    }
    if (d.publisher) setPublisher(d.publisher);
    if (d.pub_year) setPubYear(d.pub_year);
    if (d.edition) setEdition(d.edition);
    if (d.category || d.categories) {
      const pulledCats = Array.isArray(d.categories) && d.categories.length > 0 ? normalizeCategoriesList(d.categories) : (d.category ? [String(d.category)] : []);
      if (pulledCats.length > 0) {
        setCategories(pulledCats);
        setCategory(pulledCats[0]);
      } else if (d.category) {
        setCategory(d.category);
      }
    }
    if (d.format_size) setFormatSize(d.format_size);
    if (d.status) setStatus(d.status === "reference_only" ? "reference_only" : "available");
    if (includeLocationInManualPull) {
      if (d.cabinet_id) setCabinetId(String(d.cabinet_id));
      if (d.shelf_number) setShelfNumber(Number(d.shelf_number));
    }
    if (Array.isArray(d.tags) && d.tags.length > 0) {
      const sharedPulled = filterSharedSetTags(d.tags, { setName: d.set_name || setName, targetSubSeries: subSeries });
      if (sharedPulled.length > 0) {
        setTagsText((prev) => joinTagsDisplay([...sharedPulled, ...parseTagsSafe(prev)]));
      }
    }
    const derived = deriveTitleFromSetTemplate({
      setName: d.set_name,
      subSeries,
      volume,
      coverageRange,
      sampleBooks: d.sampleBooks,
    });
    if (derived) setTitle(derived);
    setManualNotice(`פרטי הסט "${d.set_name}" הוחלו בהצלחה${includeLocationInManualPull ? " (כולל מיקום)" : " (מיקום לא שונה)"}`);
  };

  const selectedManualCab = cabinets.find((c) => String(c.id) === cabinetId) || cabinets[0];
  const nextNum = Number.parseInt(nextBarcode || "100001", 10) || 100001;
  const previewStart = barcodePrefix + String(nextNum);
  const previewEnd = barcodePrefix + String(nextNum + Math.max(1, copiesCount) - 1);

  const handleSaveManual = async (keepForNextVolume: boolean) => {
    const effManualTitle = titles.length > 0 && titles[0].trim() ? titles[0].trim() : title.trim();
    if (!effManualTitle) {
      setManualError(t("errors.bookTitleRequired"));
      return;
    }
    const parsedGlobalRange = setGlobalNumber.trim() ? parseGlobalNumberRangeInput(setGlobalNumber) : null;
    if (setGlobalNumber.trim() && !parsedGlobalRange) {
      setManualError("טווח מספר כללי בסט אינו תקין (למשל: ג׳ או ד׳–ה׳)");
      return;
    }
    setSavingManual(true);
    setManualError(null);
    setManualNotice(null);

    try {
      const res = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: effManualTitle,
          titles: normalizeTitlesList(titles.length > 0 && titles[0].trim() ? titles : [effManualTitle]),
          set_name: setName.trim(),
          sub_series: subSeries.trim() || null,
          set_global_number: parsedGlobalRange ? parsedGlobalRange.start : null,
          set_global_end: parsedGlobalRange ? parsedGlobalRange.end : null,
          coverage_range: coverageRange.trim() || null,
          authors: normalizeAuthorsList(authors),
          author: joinAuthorsDisplay(authors),
          volume: volume.trim(),
          publisher: publisher.trim(),
          pub_year: pubYear.trim(),
          edition: edition.trim(),
          category: categories.length > 0 && categories[0].trim() ? categories[0].trim() : category.trim(),
          categories: normalizeCategoriesList(categories.length > 0 && categories[0].trim() ? categories : [category.trim()]),
          tags: parseTagsSafe(tagsText),
          format_size: formatSize.trim(),
          thickness_mm: thicknessMm.trim() ? Number(thicknessMm) : null,
          pages_count: pagesCount.trim() ? Number(pagesCount) : null,
          cabinet_id: cabinetId ? Number(cabinetId) : null,
          shelf_number: shelfNumber,
          notes: notes.trim(),
          status,
          copiesCount: Math.max(1, copiesCount),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "שגיאה בשמירת הספר");

      setManualNotice(
        `נשמר בהצלחה! נוצרו ברקודים: ${data.barcodes.join(", ")} (התווספו לתור המדבקות)`
      );
      setCopiesCount(1);
      if (keepForNextVolume) {
        const nextSuggested = suggestNextVolume(volume);
        setTagsText((prev) => joinTagsDisplay(filterSharedSetTags(prev, { setName: setName.trim(), allSubSeriesInSet: subSeries.trim() ? [subSeries.trim()] : [] })));
        setVolume("");
        setNextVolSuggestion(nextSuggested);
        setTimeout(() => volumeRef.current?.focus(), 40);
      } else {
        setTitle("");
        setSetName("");
        setSubSeries("");
        setSetGlobalNumber("");
        setCoverageRange("");
        setAuthors([""]);
        setVolume("");
        setNextVolSuggestion("");
        setPublisher("");
        setPubYear("");
        setEdition("");
        setTagsText("");
        setFormatSize("");
        setThicknessMm("");
        setPagesCount("");
        setNotes("");
        setTimeout(() => titleRef.current?.focus(), 40);
      }
      await onReload();
    } catch (err: any) {
      setManualError(err?.message || "שגיאה בשמירה");
    } finally {
      setSavingManual(false);
    }
  };

  return {
    subSeries,
    setSubSeries,
    setGlobalNumber,
    setSetGlobalNumber,
    coverageRange,
    setCoverageRange,
    titles,
    setTitles,
    title,
    setTitle,
    setName,
    setSetName,
    authors,
    setAuthors,
    volume,
    setVolume,
    nextVolSuggestion,
    setNextVolSuggestion,
    publisher,
    setPublisher,
    pubYear,
    setPubYear,
    edition,
    setEdition,
    categories,
    setCategories,
    setCategory,
    tagsText,
    setTagsText,
    formatSize,
    setFormatSize,
    thicknessMm,
    setThicknessMm,
    pagesCount,
    setPagesCount,
    cabinetId,
    setCabinetId,
    shelfNumber,
    setShelfNumber,
    status,
    setStatus,
    notes,
    setNotes,
    copiesCount,
    setCopiesCount,
    savingManual,
    manualNotice,
    manualError,
    includeLocationInManualPull,
    setIncludeLocationInManualPull,
    manualExistingSet,
    volumeRef,
    selectedManualCab,
    previewStart,
    previewEnd,
    handlePullSetDetailsInManual,
    handleSaveManual,
  };
}

