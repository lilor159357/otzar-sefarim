export type LegacyDiffFieldKey =
  | "title"
  | "author"
  | "publisher"
  | "pub_year"
  | "edition"
  | "category"
  | "notes";

export type LegacyPropagatableFieldKey = "publisher" | "author" | "category" | "pub_year";

export type LegacyAiConfidence = "high" | "medium" | "low";

export type LegacyDiffSeverity =
  | "same"
  | "fill_missing"
  | "suggest_replace"
  | "conflict_warning"
  | "locked";

export type LegacyDiffChoice = "keep_existing" | "use_photo";

export interface LegacyDiffFieldRow {
  field: LegacyDiffFieldKey;
  label: string;
  existingValue: string;
  extractedValue: string;
  confidence: LegacyAiConfidence;
  severity: LegacyDiffSeverity;
  defaultChoice: LegacyDiffChoice;
  locked: boolean;
  lockedReason?: string;
  requiresExplicitDecision: boolean;
}

export interface LegacyCopiesGapNotice {
  hasGap: boolean;
  expectedCopies: number;
  detectedCopies: number;
  message: string;
  autoReduced: false;
}

export const LEGACY_PROPAGATABLE_FIELDS: readonly LegacyPropagatableFieldKey[] = [
  "publisher",
  "author",
  "category",
  "pub_year",
] as const;

export const LEGACY_FORBIDDEN_PROPAGATE_FIELDS: readonly string[] = [
  "volume",
  "sub_series",
  "set_global_number",
  "set_global_end",
  "coverage_range",
  "copies",
  "verify_status",
] as const;

export const DEFAULT_LEGACY_PROPAGATE_SELECTION: Record<LegacyPropagatableFieldKey, boolean> = {
  publisher: false,
  author: false,
  category: false,
  pub_year: false,
};

const FIELD_LABELS: Record<LegacyDiffFieldKey, string> = {
  title: "שם ספר",
  author: "מחבר",
  publisher: "הוצאה לאור",
  pub_year: "שנת הוצאה",
  edition: "מהדורה",
  category: "קטגוריה",
  notes: "הערות",
};

function normVal(v: unknown): string {
  return String(v ?? "").trim().replace(/\s+/g, " ");
}

function normCompare(v: string): string {
  return v.replace(/["'״׳]/g, "").trim().toLowerCase();
}

export function buildLegacyDiffFields(input: {
  existing: {
    title?: string;
    author?: string;
    publisher?: string;
    pub_year?: string;
    edition?: string;
    category?: string;
    notes?: string;
    enrich_status?: string;
    human_override?: Record<string, string> | null;
  };
  extracted: {
    title?: string;
    author?: string;
    publisher?: string;
    pub_year?: string;
    edition?: string;
    category?: string;
    notes?: string;
  };
  fieldConfidence?: Partial<Record<LegacyDiffFieldKey, LegacyAiConfidence>> | null;
  defaultConfidence?: LegacyAiConfidence;
}): LegacyDiffFieldRow[] {
  const keys: LegacyDiffFieldKey[] = [
    "title",
    "author",
    "publisher",
    "pub_year",
    "edition",
    "category",
    "notes",
  ];
  const overrides = input.existing.human_override || {};
  const isVerifiedFromWeb = input.existing.enrich_status === "verified";
  const fallbackConf: LegacyAiConfidence = input.defaultConfidence || "medium";
  const rows: LegacyDiffFieldRow[] = [];

  for (const field of keys) {
    const existingValue = normVal(input.existing[field]);
    const extractedValue = normVal(input.extracted[field]);
    if (!existingValue && !extractedValue) continue;
    const confidence: LegacyAiConfidence = input.fieldConfidence?.[field] || fallbackConf;
    const locked = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, field) && normVal(overrides[field]) !== "");
    const same = normCompare(existingValue) === normCompare(extractedValue);

    if (same || (!extractedValue && existingValue)) {
      rows.push({
        field,
        label: FIELD_LABELS[field],
        existingValue,
        extractedValue,
        confidence,
        severity: "same",
        defaultChoice: "keep_existing",
        locked,
        lockedReason: locked ? "נעול ע״י עריכה ידנית (human_override)" : undefined,
        requiresExplicitDecision: false,
      });
      continue;
    }

    if (locked) {
      rows.push({
        field,
        label: FIELD_LABELS[field],
        existingValue,
        extractedValue,
        confidence,
        severity: "locked",
        defaultChoice: "keep_existing",
        locked: true,
        lockedReason: "נעול ע״י עריכה ידנית (human_override) — לא יוחלף אוטומטית",
        requiresExplicitDecision: false,
      });
      continue;
    }

    if (!existingValue && extractedValue) {
      rows.push({
        field,
        label: FIELD_LABELS[field],
        existingValue,
        extractedValue,
        confidence,
        severity: "fill_missing",
        defaultChoice: "use_photo",
        locked: false,
        requiresExplicitDecision: false,
      });
      continue;
    }

    // Both non-empty and different
    if ((field === "author" || field === "title") && isVerifiedFromWeb) {
      rows.push({
        field,
        label: FIELD_LABELS[field],
        existingValue,
        extractedValue,
        confidence,
        severity: "conflict_warning",
        defaultChoice: "keep_existing",
        locked: false,
        requiresExplicitDecision: true,
      });
      continue;
    }

    if (field === "pub_year" || field === "publisher" || field === "edition") {
      const clearPhoto = confidence === "high" || confidence === "medium";
      rows.push({
        field,
        label: FIELD_LABELS[field],
        existingValue,
        extractedValue,
        confidence,
        severity: "suggest_replace",
        defaultChoice: clearPhoto ? "use_photo" : "keep_existing",
        locked: false,
        requiresExplicitDecision: !clearPhoto,
      });
      continue;
    }

    rows.push({
      field,
      label: FIELD_LABELS[field],
      existingValue,
      extractedValue,
      confidence,
      severity: "conflict_warning",
      defaultChoice: "keep_existing",
      locked: false,
      requiresExplicitDecision: true,
    });
  }

  return rows;
}

export function buildCopiesGapNotice(
  expectedCopiesRaw: number | null | undefined,
  detectedCopiesRaw: number | null | undefined
): LegacyCopiesGapNotice {
  const expectedCopies = Math.max(1, Math.round(Number(expectedCopiesRaw) || 1));
  const detectedCopies = Math.max(0, Math.round(Number(detectedCopiesRaw) || 0));
  if (detectedCopies === expectedCopies) {
    return {
      hasGap: false,
      expectedCopies,
      detectedCopies,
      message: `זוהו ${detectedCopies} מתוך ${expectedCopies} עותקים`,
      autoReduced: false,
    };
  }
  return {
    hasGap: true,
    expectedCopies,
    detectedCopies,
    message: `פער עותקים: זוהו ${detectedCopies} מתוך ${expectedCopies} (לא מוקטן אוטומטית)`,
    autoReduced: false,
  };
}

export function areLegacyConflictsResolved(
  rows: LegacyDiffFieldRow[],
  resolvedFields: Record<string, boolean>
): boolean {
  for (const r of rows) {
    if (r.locked) continue;
    if (r.requiresExplicitDecision && !resolvedFields[r.field]) {
      return false;
    }
  }
  return true;
}

export function canPropagateFieldToSibling(
  sibling: {
    verify_status?: string;
    human_override?: Record<string, string> | null;
  },
  field: string
): boolean {
  if ((LEGACY_FORBIDDEN_PROPAGATE_FIELDS as readonly string[]).includes(field)) {
    return false;
  }
  if (!(LEGACY_PROPAGATABLE_FIELDS as readonly string[]).includes(field)) {
    return false;
  }
  if (sibling.verify_status !== "pending") {
    return false;
  }
  const ov = sibling.human_override || {};
  if (Object.prototype.hasOwnProperty.call(ov, field) && normVal(ov[field]) !== "") {
    return false;
  }
  return true;
}

export function filterAllowedLegacyPropagateFields(
  selected: Partial<Record<string, boolean>> | null | undefined
): LegacyPropagatableFieldKey[] {
  if (!selected || typeof selected !== "object") return [];
  return LEGACY_PROPAGATABLE_FIELDS.filter((k) => Boolean(selected[k]));
}

export interface LegacyClaimState {
  claimed_by?: string | null;
  claimed_at?: string | null;
}

export type LegacyClaimDecision = "claim" | "proceed" | "skip";

/**
 * Pure claim state machine for Firestore runTransaction across multiple Desktop instances.
 */
export function decideLegacyClaimAction(input: {
  existing: LegacyClaimState | null | undefined;
  myDeviceId: string;
  nowMs?: number;
  leaseMs?: number;
}): LegacyClaimDecision {
  const myId = String(input.myDeviceId || "").trim();
  if (!myId) return "skip";
  const nowMs = input.nowMs ?? Date.now();
  const leaseMs = input.leaseMs ?? 90_000;
  const claimedBy = String(input.existing?.claimed_by || "").trim();
  if (!claimedBy) return "claim";
  if (claimedBy === myId) return "proceed";
  const claimedAtMs = input.existing?.claimed_at ? Date.parse(String(input.existing.claimed_at)) : NaN;
  if (!Number.isFinite(claimedAtMs) || nowMs - claimedAtMs > leaseMs) {
    return "claim";
  }
  return "skip";
}

export function shouldOverwriteLocalLegacyItemFromRemote(
  local: { verify_status?: string; updated_at?: string } | null | undefined,
  remote: { verify_status?: string; updated_at?: string }
): boolean {
  if (!local) return true;
  // Never downgrade verified_to_books back to pending/missing/skipped
  if (local.verify_status === "verified_to_books" && remote.verify_status !== "verified_to_books") {
    return false;
  }
  const localTs = local.updated_at ? Date.parse(String(local.updated_at)) : 0;
  const remoteTs = remote.updated_at ? Date.parse(String(remote.updated_at)) : 0;
  if (Number.isFinite(remoteTs) && Number.isFinite(localTs)) {
    return remoteTs > localTs;
  }
  return String(remote.updated_at || "") > String(local.updated_at || "");
}