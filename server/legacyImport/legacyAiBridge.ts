import type { DbClient } from "../db/adapter.ts";
import { buildNormalizedBookSearch, enqueueSyncOutbox, newSyncId } from "../db/schema.ts";
import { parseTagsSafe } from "../../shared/torah/tags.ts";
import {
  canPropagateFieldToSibling,
  filterAllowedLegacyPropagateFields,
  shouldOverwriteLocalLegacyItemFromRemote,
  type LegacyPropagatableFieldKey,
} from "../../shared/torah/legacyDiffRules.ts";
import {
  ensureLegacyImportSchema,
  getLegacyImportItemsByIds,
  processLegacyVerifyRequest,
  rowToLegacyDto,
  type LegacyImportItemDto,
  type LegacyImportItemRow,
} from "./legacyImportRepo.ts";

export interface LegacyResolutionPayload {
  legacyItemId?: string | null;
  legacySetItemIds?: string[];
  splitAsNewEdition?: boolean;
  /** Resolved shared field values chosen explicitly by the user */
  resolvedFields?: Partial<Record<"title" | "author" | "publisher" | "pub_year" | "edition" | "category" | "notes", string>>;
  /** Which shared fields should propagate to remaining pending siblings (pub_year MUST be opted in!) */
  propagateFields?: Partial<Record<LegacyPropagatableFieldKey, boolean>>;
  /** For shelf-set approvals: matched legacy item ids detected on shelf (+ copies count) */
  matchedSetItems?: Array<{
    legacy_id: string;
    detected_copies?: number;
    approved?: boolean;
  }>;
  cabinet_id?: number | null;
  cabinet_code?: string;
  shelf_number?: number | null;
  copiesCount?: number;
  createdBarcodes?: string[];
}

export function parseLegacySetIdsField(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((x) => String(x || "").trim()).filter(Boolean)));
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((x) => String(x || "").trim()).filter(Boolean)));
      }
    } catch {
      return Array.from(new Set(raw.split(",").map((x) => x.trim()).filter(Boolean)));
    }
  }
  return [];
}

/**
 * Formats expected Excel volumes so Gemini matches spines directly to legacy IDs
 * and never invents/deletes expected rows silently.
 */
export function buildLegacySetAiContextPrompt(items: LegacyImportItemDto[], baseSetName?: string): string {
  if (!items.length) return "";
  const lines: string[] = [
    "",
    `רשימת עזר של כרכים צפויים מהאקסל עבור הסט "${baseSetName || items[0].set_name || items[0].title}":`,
    "הוראות חובה לזיהוי סט מאימות מדף:",
    "- זהה אילו כרכים מהרשימה מופיעים בצילומי השדרות והחזר עבורם legacy_id מדויק ואת detected_copies שנראו.",
    "- כרכים שלא נראים בתמונה — אל תמציא ואל תוסיף אותם כמזוהים (הם יישארו ממתינים).",
    "- אם נראה כרך נוסף של אותו סט שאינו מופיע ברשימה, הוסף אותו עם legacy_id ריק וסמן unmatched_volume = true.",
    "- דווח את רמת הביטחון הכוללת (confidence: 'high' | 'medium' | 'low') עבור השדות המשותפים שחולצו מהתמונות.",
    "כרכים צפויים מהאקסל:",
  ];
  for (const it of items) {
    const ovKeys = Object.keys(it.human_override || {});
    const parts = [
      `id=${it.id}`,
      it.sub_series ? `תת-סדרה="${it.sub_series}"` : "",
      it.volume ? `כרך="${it.volume}"` : "",
      it.set_global_number != null ? `מספר_בסט=${it.set_global_number}` : "",
      it.coverage_range ? `טווח="${it.coverage_range}"` : "",
      it.copies > 1 ? `עותקים_צפויים=${it.copies}` : "עותקים_צפויים=1",
      it.author ? `מחבר="${it.author}"` : "",
      it.publisher ? `הוצאה="${it.publisher}"` : "",
      it.enrich_status ? `סטטוס="${it.enrich_status}"` : "",
      ovKeys.length > 0 ? `שדות_נעולים=[${ovKeys.join(",")}]` : "",
    ].filter(Boolean);
    lines.push(`- ${parts.join(" | ")}`);
  }
  return lines.join("\n");
}

export function buildLegacySingleAiContextPrompt(item: LegacyImportItemDto): string {
  const ovKeys = Object.keys(item.human_override || {});
  return [
    "",
    `הקשר אימות מדף (פריט אקסל ${item.id}):`,
    `- שם קיים: "${item.title}"`,
    item.set_name ? `- סט: "${item.set_name}"` : "",
    item.sub_series ? `- תת-סדרה: "${item.sub_series}"` : "",
    item.volume ? `- כרך: "${item.volume}"` : "",
    item.author ? `- מחבר קיים: "${item.author}" (סטטוס: ${item.enrich_status})` : "",
    item.publisher ? `- הוצאה קיימת: "${item.publisher}"` : "",
    item.pub_year ? `- שנה קיימת: "${item.pub_year}"` : "",
    item.copies > 1 ? `- עותקים צפויים באקסל: ${item.copies}` : "",
    ovKeys.length > 0 ? `- שדות שנערכו ידנית (לא לדרוס): ${ovKeys.join(", ")}` : "",
    "- החזר confidence ('high' | 'medium' | 'low') לפי חדות הצילום.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function propagateSharedFieldsToLegacySetSiblings(
  db: DbClient,
  input: {
    sourceItemId: string;
    setName: string;
    legacyShelf?: string;
    fields: Partial<Record<LegacyPropagatableFieldKey, string>>;
    selectedFields: Partial<Record<LegacyPropagatableFieldKey, boolean>>;
    nowIso?: string;
  }
): LegacyImportItemDto[] {
  ensureLegacyImportSchema(db);
  const allowedKeys = filterAllowedLegacyPropagateFields(input.selectedFields);
  if (allowedKeys.length === 0) return [];
  const cleanSet = String(input.setName || "").trim();
  if (!cleanSet) return [];
  const nowIso = input.nowIso || new Date().toISOString();

  const siblingRows = input.legacyShelf
    ? db.all<LegacyImportItemRow>(
        "SELECT * FROM legacy_import_items WHERE set_name = ? AND legacy_shelf = ? AND id != ? AND verify_status = 'pending'",
        cleanSet,
        input.legacyShelf,
        input.sourceItemId
      )
    : db.all<LegacyImportItemRow>(
        "SELECT * FROM legacy_import_items WHERE set_name = ? AND id != ? AND verify_status = 'pending'",
        cleanSet,
        input.sourceItemId
      );

  const updatedIds: string[] = [];
  for (const sib of siblingRows) {
    const dto = rowToLegacyDto(sib);
    let nextAuthor = sib.author;
    let nextPublisher = sib.publisher;
    let nextCategory = sib.category;
    let nextPubYear = sib.pub_year;
    const nextOverrides: Record<string, string> = { ...(dto.human_override || {}) };
    let changed = false;

    for (const key of allowedKeys) {
      const val = input.fields[key];
      if (typeof val !== "string" || !val.trim()) continue;
      if (!canPropagateFieldToSibling(dto, key)) continue;
      const cleanVal = val.trim();
      if (key === "author" && nextAuthor !== cleanVal) {
        nextAuthor = cleanVal;
        nextOverrides.author = cleanVal;
        changed = true;
      } else if (key === "publisher" && nextPublisher !== cleanVal) {
        nextPublisher = cleanVal;
        nextOverrides.publisher = cleanVal;
        changed = true;
      } else if (key === "category" && nextCategory !== cleanVal) {
        nextCategory = cleanVal;
        nextOverrides.category = cleanVal;
        changed = true;
      } else if (key === "pub_year" && nextPubYear !== cleanVal) {
        nextPubYear = cleanVal;
        nextOverrides.pub_year = cleanVal;
        changed = true;
      }
    }

    if (changed) {
      db.run(
        `UPDATE legacy_import_items
         SET author = ?, publisher = ?, category = ?, pub_year = ?, human_override_json = ?, updated_at = ?
         WHERE id = ?`,
        nextAuthor,
        nextPublisher,
        nextCategory,
        nextPubYear,
        JSON.stringify(nextOverrides),
        nowIso,
        sib.id
      );
      updatedIds.push(sib.id);
    }
  }
  return updatedIds.length > 0 ? getLegacyImportItemsByIds(db, updatedIds) : [];
}

/**
 * Links an approved AI queue item back to `legacy_import_items` (single or shelf-set).
 * NEVER deletes or auto-marks unseen volumes as missing — they remain `pending`.
 */
export function applyLegacyEnrichmentAfterQueueApprove(
  db: DbClient,
  payload: LegacyResolutionPayload,
  nowIso = new Date().toISOString()
): { updatedLegacyItems: LegacyImportItemDto[]; propagatedCount: number } {
  ensureLegacyImportSchema(db);
  if (payload.splitAsNewEdition) {
    return { updatedLegacyItems: [], propagatedCount: 0 };
  }

  const updatedIds = new Set<string>();
  const rf = payload.resolvedFields || {};

  // Single legacy item linking
  if (payload.legacyItemId && !payload.legacySetItemIds?.length) {
    const row = db.get<LegacyImportItemRow>(
      "SELECT * FROM legacy_import_items WHERE id = ?",
      payload.legacyItemId
    );
    if (row) {
      const dto = rowToLegacyDto(row);
      const ov = { ...(dto.human_override || {}) };
      const pick = (key: "title" | "author" | "publisher" | "pub_year" | "category" | "notes", fallback: string) => {
        if (Object.prototype.hasOwnProperty.call(ov, key) && String(ov[key] || "").trim()) {
          return fallback;
        }
        if (typeof rf[key] === "string" && rf[key]!.trim()) {
          ov[key] = rf[key]!.trim();
          return rf[key]!.trim();
        }
        return fallback;
      };
      const nextTitle = pick("title", row.title);
      const nextAuthor = pick("author", row.author);
      const nextPublisher = pick("publisher", row.publisher);
      const nextPubYear = pick("pub_year", row.pub_year);
      const nextCategory = pick("category", row.category);
      const nextNotes = pick("notes", row.notes);
      const barcodes = payload.createdBarcodes && payload.createdBarcodes.length > 0
        ? payload.createdBarcodes
        : dto.verified_barcodes;

      const cabId = payload.cabinet_id != null ? Number(payload.cabinet_id) : row.cabinet_id;
      const cabCode = payload.cabinet_code || row.cabinet_code || "";
      const shelfNum = payload.shelf_number != null ? Number(payload.shelf_number) : row.shelf_number;

      db.run(
        `UPDATE legacy_import_items
         SET title = ?, author = ?, publisher = ?, pub_year = ?, category = ?, notes = ?,
             verify_status = 'verified_to_books',
             verified_copies = ?,
             verified_barcodes_json = ?,
             verified_at = ?,
             cabinet_id = ?,
             cabinet_code = ?,
             shelf_number = ?,
             human_override_json = ?,
             updated_at = ?
         WHERE id = ?`,
        nextTitle,
        nextAuthor,
        nextPublisher,
        nextPubYear,
        nextCategory,
        nextNotes,
        Math.max(dto.verified_copies, barcodes.length),
        JSON.stringify(Array.from(new Set(barcodes))),
        row.verified_at || nowIso,
        cabId,
        cabCode,
        shelfNum,
        JSON.stringify(ov),
        nowIso,
        row.id
      );
      updatedIds.add(row.id);

      const propagated = propagateSharedFieldsToLegacySetSiblings(db, {
        sourceItemId: row.id,
        setName: row.set_name,
        legacyShelf: row.legacy_shelf,
        fields: {
          author: rf.author,
          publisher: rf.publisher,
          category: rf.category,
          pub_year: rf.pub_year,
        },
        selectedFields: payload.propagateFields || {},
        nowIso,
      });
      for (const p of propagated) updatedIds.add(p.id);

      return {
        updatedLegacyItems: getLegacyImportItemsByIds(db, Array.from(updatedIds)),
        propagatedCount: propagated.length,
      };
    }
  }

  // Shelf-set batch linking: only matched & approved items become verified_to_books; unseen remain pending!
  if (payload.matchedSetItems && payload.matchedSetItems.length > 0) {
    let propagatedCount = 0;
    let firstSource: LegacyImportItemDto | null = null;
    for (const m of payload.matchedSetItems) {
      if (m.approved === false) continue;
      const legacyId = String(m.legacy_id || "").trim();
      if (!legacyId) continue;
      const row = db.get<LegacyImportItemRow>(
        "SELECT * FROM legacy_import_items WHERE id = ?",
        legacyId
      );
      if (!row) continue;
      const dto = rowToLegacyDto(row);
      if (!firstSource) firstSource = dto;

      const reqRes = processLegacyVerifyRequest(
        db,
        {
          request_id: `ai_set_${Date.now()}_${legacyId}`,
          item_id: legacyId,
          action: "verify",
          // Never auto-reduce expected copies from photo; respect max(expected, detected) only if not already verified
          copies: Math.max(row.copies || 1, Number(m.detected_copies) || 1),
          cabinet_id: payload.cabinet_id,
          cabinet_code: payload.cabinet_code,
          shelf_number: payload.shelf_number,
          author: !dto.human_override.author && rf.author ? rf.author : undefined,
          publisher: !dto.human_override.publisher && rf.publisher ? rf.publisher : undefined,
          pub_year: !dto.human_override.pub_year && rf.pub_year ? rf.pub_year : undefined,
          device_id: "desktop_ai_set",
        },
        nowIso
      );
      if (reqRes.ok) {
        for (const ui of reqRes.updatedItems) updatedIds.add(ui.id);
      }
      if (!dto.human_override.category && rf.category && rf.category.trim()) {
        db.run(
          "UPDATE legacy_import_items SET category = ?, updated_at = ? WHERE id = ?",
          rf.category.trim(),
          nowIso,
          legacyId
        );
        updatedIds.add(legacyId);
      }
    }

    if (firstSource) {
      const propagated = propagateSharedFieldsToLegacySetSiblings(db, {
        sourceItemId: firstSource.id,
        setName: firstSource.set_name,
        legacyShelf: firstSource.legacy_shelf,
        fields: {
          author: rf.author,
          publisher: rf.publisher,
          category: rf.category,
          pub_year: rf.pub_year,
        },
        selectedFields: payload.propagateFields || {},
        nowIso,
      });
      propagatedCount = propagated.length;
      for (const p of propagated) updatedIds.add(p.id);
    }

    return {
      updatedLegacyItems: getLegacyImportItemsByIds(db, Array.from(updatedIds)),
      propagatedCount,
    };
  }

  return { updatedLegacyItems: [], propagatedCount: 0 };
}

/**
 * Safe pull-merge for a second Desktop pulling `legacy_import_items` from Firestore.
 * Never overwrites newer local edits or downgrades `verified_to_books`.
 */
export function mergePulledLegacyItemsFromFirestore(
  db: DbClient,
  remoteItems: Array<Record<string, unknown>>
): { inserted: number; updated: number; skipped: number } {
  ensureLegacyImportSchema(db);
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  db.transaction(() => {
    for (const r of remoteItems) {
      const id = String(r.id || "").trim();
      if (!id) continue;
      const local = db.get<LegacyImportItemRow>("SELECT * FROM legacy_import_items WHERE id = ?", id);
      if (
        !shouldOverwriteLocalLegacyItemFromRemote(
          local ? { verify_status: local.verify_status, updated_at: local.updated_at } : null,
          { verify_status: String(r.verify_status || "pending"), updated_at: String(r.updated_at || "") }
        )
      ) {
        skipped++;
        continue;
      }
      const tagsJson = JSON.stringify(parseTagsSafe(r.tags));
      const candidatesJson = JSON.stringify(r.candidates || {});
      const barcodesJson = JSON.stringify(Array.isArray(r.verified_barcodes) ? r.verified_barcodes : []);
      const overrideJson = JSON.stringify(r.human_override && typeof r.human_override === "object" ? r.human_override : {});

      if (!local) {
        db.run(
          `INSERT INTO legacy_import_items (
            id, sheet_id, sheet_label, source_ref, legacy_shelf, raw_text, title, set_name, sub_series, volume,
            set_global_number, set_global_end, coverage_range, author, publisher, pub_year, category, notes,
            correction_note, copies, enrich_status, enrich_note, enrich_source, enrich_url, tags, candidates_json,
            verify_status, verified_copies, verified_barcodes_json, verified_at, cabinet_id, cabinet_code,
            shelf_number, human_override_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          String(r.sheet_id || ""),
          String(r.sheet_label || ""),
          String(r.source_ref || ""),
          String(r.legacy_shelf || ""),
          String(r.raw_text || ""),
          String(r.title || ""),
          String(r.set_name || ""),
          String(r.sub_series || ""),
          String(r.volume || ""),
          r.set_global_number != null ? Number(r.set_global_number) : null,
          r.set_global_end != null ? Number(r.set_global_end) : null,
          String(r.coverage_range || ""),
          String(r.author || ""),
          String(r.publisher || ""),
          String(r.pub_year || ""),
          String(r.category || ""),
          String(r.notes || ""),
          String(r.correction_note || ""),
          Math.max(1, Number(r.copies) || 1),
          String(r.enrich_status || "pending"),
          String(r.enrich_note || ""),
          String(r.enrich_source || ""),
          String(r.enrich_url || ""),
          tagsJson,
          candidatesJson,
          String(r.verify_status || "pending"),
          Math.max(0, Number(r.verified_copies) || 0),
          barcodesJson,
          r.verified_at ? String(r.verified_at) : null,
          r.cabinet_id != null ? Number(r.cabinet_id) : null,
          String(r.cabinet_code || ""),
          r.shelf_number != null ? Number(r.shelf_number) : null,
          overrideJson,
          String(r.updated_at || new Date().toISOString())
        );
        inserted++;
      } else {
        db.run(
          `UPDATE legacy_import_items
           SET title = ?, set_name = ?, sub_series = ?, volume = ?, set_global_number = ?, set_global_end = ?,
               coverage_range = ?, author = ?, publisher = ?, pub_year = ?, category = ?, notes = ?, copies = ?,
               enrich_status = ?, enrich_note = ?, enrich_source = ?, enrich_url = ?, tags = ?, candidates_json = ?,
               verify_status = ?, verified_copies = ?, verified_barcodes_json = ?, verified_at = ?, cabinet_id = ?,
               cabinet_code = ?, shelf_number = ?, human_override_json = ?, updated_at = ?
           WHERE id = ?`,
          String(r.title || local.title),
          String(r.set_name || local.set_name),
          String(r.sub_series || local.sub_series),
          String(r.volume || local.volume),
          r.set_global_number != null ? Number(r.set_global_number) : local.set_global_number,
          r.set_global_end != null ? Number(r.set_global_end) : local.set_global_end,
          String(r.coverage_range || local.coverage_range),
          String(r.author || local.author),
          String(r.publisher || local.publisher),
          String(r.pub_year || local.pub_year),
          String(r.category || local.category),
          String(r.notes || local.notes),
          Math.max(1, Number(r.copies) || local.copies),
          String(r.enrich_status || local.enrich_status),
          String(r.enrich_note || local.enrich_note),
          String(r.enrich_source || local.enrich_source),
          String(r.enrich_url || local.enrich_url),
          tagsJson,
          candidatesJson,
          String(r.verify_status || local.verify_status),
          Math.max(0, Number(r.verified_copies) || local.verified_copies),
          barcodesJson,
          r.verified_at ? String(r.verified_at) : local.verified_at,
          r.cabinet_id != null ? Number(r.cabinet_id) : local.cabinet_id,
          String(r.cabinet_code || local.cabinet_code),
          r.shelf_number != null ? Number(r.shelf_number) : local.shelf_number,
          overrideJson,
          String(r.updated_at || local.updated_at),
          id
        );
        updated++;
      }
    }
  });

  // Reference check to avoid unused import warning
  void buildNormalizedBookSearch;
  void enqueueSyncOutbox;
  void newSyncId;
  return { inserted, updated, skipped };
}