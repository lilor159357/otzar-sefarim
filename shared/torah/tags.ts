import { TORAH_CANONICAL_ENTRIES } from "./volumeAndCoverage.ts";

const PARASHA_NAMES = [
  "בראשית", "נח", "לך לך", "וירא", "חיי שרה", "תולדות", "ויצא", "וישלח", "וישב", "מקץ", "ויגש", "ויחי",
  "שמות", "וארא", "בא", "בשלח", "יתרו", "משפטים", "תרומה", "תצוה", "תצווה", "כי תשא", "ויקהל", "פקודי",
  "ויקרא", "צו", "שמיני", "תזריע", "מצורע", "אחרי מות", "קדושים", "אמור", "בהר", "בחוקותי", "בחוקתי",
  "במדבר", "נשא", "בהעלותך", "בהעלתך", "שלח", "שלח לך", "קרח", "חקת", "חוקת", "בלק", "פנחס", "מטות", "מסעי",
  "דברים", "ואתחנן", "עקב", "ראה", "שופטים", "כי תצא", "כי תבוא", "נצבים", "ניצבים", "וילך", "האזינו", "וזאת הברכה",
];

function normTagKey(v: string): string {
  return v
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'״׳]/g, "")
    .replace(/[\-_\/\\.,:;!?()\[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripVolumePrefix(norm: string): string {
  return norm
    .replace(/^(?:מסכת|סדר|ספר|חומש|פרשת|פרשה|הלכות|הלכה|חלק|כרך)\s+/, "")
    .trim();
}

const VOLUME_SPECIFIC_CANON_SET: Set<string> = (() => {
  const s = new Set<string>();
  for (const [term] of TORAH_CANONICAL_ENTRIES) {
    const n = normTagKey(term);
    if (n && n !== "מפתח" && n !== "מפתחות" && n !== "השלמה" && n !== "נספחים") {
      s.add(n);
    }
  }
  for (const p of PARASHA_NAMES) {
    const n = normTagKey(p);
    if (n) s.add(n);
  }
  for (const extra of [
    "זרעים", "סדר זרעים", "מועד", "סדר מועד", "נשים", "סדר נשים",
    "נזיקין", "סדר נזיקין", "קדשים", "סדר קדשים", "קדושים", "טהרות", "סדר טהרות",
    "ספר המדע", "ספר אהבה", "ספר זמנים", "ספר נשים", "ספר קדושה", "ספר הפלאה",
    "ספר זרעים", "ספר עבודה", "ספר הקרבנות", "ספר קרבנות", "ספר טהרה",
    "ספר נזיקין", "ספר קנין", "ספר קניין", "ספר משפטים", "ספר שופטים",
    "אורח חיים", "יורה דעה", "אבן העזר", "חושן משפט", "חושן המשפט",
    "מדע", "אהבה", "זמנים", "קדושה", "הפלאה", "עבודה", "קרבנות", "טהרה", "קנין", "קניין",
  ]) {
    s.add(normTagKey(extra));
  }
  return s;
})();

export function sanitizeTagToken(raw: unknown): string {
  if (raw == null) return "";
  let s = String(raw).trim();
  if (!s) return "";

  while (s.includes('""')) {
    s = s.replace(/""/g, '"');
  }

  if (s.startsWith("[") && s.endsWith("]")) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith("[") && !s.includes("]")) {
    s = s.slice(1).trim();
  } else if (s.endsWith("]") && !s.includes("[")) {
    s = s.slice(0, -1).trim();
  }

  // Strip stray outer ASCII double quotes (Hebrew gershayim is always internal, never leading/trailing)
  while (s.startsWith('"')) s = s.slice(1).trim();
  while (s.endsWith('"')) s = s.slice(0, -1).trim();

  // Strip wrapping single quotes only if matched at both ends (preserving trailing geresh like א')
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith("'")) {
    s = s.slice(1).trim();
  }

  s = s.replace(/\s+/g, " ").trim();
  if (!s || s.length <= 1) return "";
  if (s.includes("\uFFFD")) return "";
  if (!/[\p{L}\p{N}]/u.test(s)) return "";
  const lower = s.toLowerCase();
  if (lower === "null" || lower === "undefined") return "";
  return s;
}

export function dedupeTagsList(tags: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of tags) {
    const clean = sanitizeTagToken(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function parseTagsSafe(raw: unknown, depth = 0): string[] {
  if (raw == null || depth > 3) return [];
  if (Array.isArray(raw)) {
    return dedupeTagsList(raw);
  }
  const trimmed = String(raw).trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return dedupeTagsList(parsed);
      }
      if (typeof parsed === "string") {
        return parseTagsSafe(parsed, depth + 1);
      }
    } catch {
      if (trimmed.startsWith("[")) {
        let inner = trimmed.slice(1);
        if (inner.endsWith("]")) inner = inner.slice(0, -1);
        inner = inner.trim();
        if (!inner) return [];
        if (/["']\s*,\s*["']/.test(inner)) {
          return dedupeTagsList(inner.split(/["']\s*,\s*["']/));
        }
        return dedupeTagsList(inner.split(/[,;\n\r]+/));
      }
    }
  }

  // Plain comma / semicolon / newline separated string — NEVER split on quotes (") or gershayim (״)
  return dedupeTagsList(trimmed.split(/[,;\n\r]+/));
}

export function serializeTagsJson(raw: unknown): string {
  return JSON.stringify(parseTagsSafe(raw));
}

export function joinTagsDisplay(raw: unknown): string {
  return parseTagsSafe(raw).join(", ");
}

export interface SetTagFilterContext {
  setName?: string;
  targetSubSeries?: string;
  allSubSeriesInSet?: string[];
}

export function isVolumeSpecificTag(tag: string, context?: SetTagFilterContext): boolean {
  const clean = sanitizeTagToken(tag);
  if (!clean) return true;
  const norm = normTagKey(clean);
  if (!norm) return true;
  const core = stripVolumePrefix(norm);

  const setNorm = context?.setName ? normTagKey(context.setName) : "";
  const targetSubNorm = context?.targetSubSeries ? normTagKey(context.targetSubSeries) : "";
  const targetSubCore = targetSubNorm ? stripVolumePrefix(targetSubNorm) : "";

  // If the set name itself explicitly contains this term (e.g. set "מסכת שבת מבוארת"), it belongs to the whole set
  if (setNorm && ((core.length >= 2 && setNorm.includes(core)) || (norm.length >= 2 && setNorm.includes(norm)))) {
    return false;
  }

  // If this tag matches the specific target sub_series we are cataloging into, allow it for this volume
  if (targetSubNorm && (norm === targetSubNorm || core === targetSubNorm || (targetSubCore && (core === targetSubCore || norm === targetSubCore)))) {
    return false;
  }

  // Explicit volume/tractate/chumash/parasha/section prefixes
  if (/^(?:מסכת|פרשת|חומש)\s+/.test(norm)) {
    return true;
  }
  if (/^(?:כרך|חלק|סימן|סימנים|דף|דפים|פרק|פרקים)\s+[א-ת0-9]+/.test(norm)) {
    return true;
  }

  if (VOLUME_SPECIFIC_CANON_SET.has(norm) || (core && VOLUME_SPECIFIC_CANON_SET.has(core))) {
    return true;
  }

  if (context?.allSubSeriesInSet && context.allSubSeriesInSet.length > 0) {
    for (const sub of context.allSubSeriesInSet) {
      const subNorm = normTagKey(String(sub || ""));
      if (!subNorm) continue;
      const subCore = stripVolumePrefix(subNorm);
      if (targetSubNorm && (subNorm === targetSubNorm || (targetSubCore && subCore === targetSubCore))) {
        continue;
      }
      if (norm === subNorm || core === subNorm || (subCore && (core === subCore || norm === subCore))) {
        return true;
      }
    }
  }

  return false;
}

export function filterSharedSetTags(tags: unknown, context?: SetTagFilterContext): string[] {
  const parsed = parseTagsSafe(tags);
  return parsed.filter((t) => !isVolumeSpecificTag(t, context));
}

export function computeSharedSetTags(
  rows: Array<{ tags?: unknown; sub_series?: string | null }>,
  setName?: string
): string[] {
  if (!rows || rows.length === 0) return [];
  const allSubSeries = Array.from(
    new Set(rows.map((r) => String(r.sub_series || "").trim()).filter(Boolean))
  );
  const ctx: SetTagFilterContext = { setName, allSubSeriesInSet: allSubSeries };

  const rowTagSets: Array<Map<string, string>> = [];
  const globalCounts = new Map<string, { display: string; count: number }>();

  for (const row of rows) {
    const filtered = filterSharedSetTags(row.tags, ctx);
    const seenRow = new Map<string, string>();
    for (const tag of filtered) {
      const key = tag.toLowerCase();
      if (!seenRow.has(key)) {
        seenRow.set(key, tag);
        const prev = globalCounts.get(key);
        if (prev) prev.count += 1;
        else globalCounts.set(key, { display: tag, count: 1 });
      }
    }
    rowTagSets.push(seenRow);
  }

  if (rows.length >= 3) {
    const repeated = Array.from(globalCounts.values())
      .filter((entry) => entry.count >= 2)
      .sort((a, b) => b.count - a.count)
      .map((entry) => entry.display);
    if (repeated.length > 0) {
      return repeated;
    }
  }

  return Array.from(globalCounts.values())
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.display);
}
