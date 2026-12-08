export interface ExistingSetLocationSummary {
  set_name: string;
  cabinet_id?: number | null;
  cabinet_sync_id?: string | null;
  cabinet_code?: string | null;
  shelf_number?: number | null;
}

export interface ContinueSetLocationResolution<TId extends string | number> {
  cabinetId: TId | null;
  shelfNumber: number | null;
  locationDiffersFromActive: boolean;
  previousLocationLabel: string | null;
}

/**
 * Resolves metadata-only continuation for an existing book set.
 * Never overwrites the caller active cabinet or shelf; only reports
 * an informational notice when the previous set books reside elsewhere.
 */
export function resolveContinueSetMetadataOnly<TId extends string | number>(input: {
  currentCabinetId: TId | null;
  currentShelfNumber: number | null;
  existingSet: ExistingSetLocationSummary | null;
}): ContinueSetLocationResolution<TId> {
  const { currentCabinetId, currentShelfNumber, existingSet } = input;
  const activeCab = currentCabinetId != null && String(currentCabinetId).trim() !== "" ? currentCabinetId : null;
  const activeShelf = currentShelfNumber != null && Number.isFinite(Number(currentShelfNumber)) && Number(currentShelfNumber) > 0
    ? Math.round(Number(currentShelfNumber))
    : null;

  if (!existingSet) {
    return {
      cabinetId: activeCab,
      shelfNumber: activeShelf,
      locationDiffersFromActive: false,
      previousLocationLabel: null,
    };
  }

  const prevCabId = existingSet.cabinet_id != null && Number(existingSet.cabinet_id) > 0 ? Number(existingSet.cabinet_id) : null;
  const prevCabSync = existingSet.cabinet_sync_id ? String(existingSet.cabinet_sync_id).trim() : null;
  const prevCabCode = existingSet.cabinet_code ? String(existingSet.cabinet_code).trim() : null;
  const prevShelf = existingSet.shelf_number != null && Number.isFinite(Number(existingSet.shelf_number)) && Number(existingSet.shelf_number) > 0
    ? Math.round(Number(existingSet.shelf_number))
    : null;

  const hasPrevCab = Boolean(prevCabId != null || prevCabSync || prevCabCode);
  const cabMatches =
    activeCab == null
      ? !hasPrevCab
      : (prevCabId != null && String(activeCab) === String(prevCabId)) ||
        (prevCabSync != null && String(activeCab) === prevCabSync);
  const shelfMatches = prevShelf == null || activeShelf == null || activeShelf === prevShelf;
  const locationDiffersFromActive = Boolean(hasPrevCab && (!cabMatches || !shelfMatches));

  const prevParts: string[] = [];
  if (prevCabCode) prevParts.push(`ארון ${prevCabCode}`);
  if (prevShelf != null) prevParts.push(`מדף ${prevShelf}`);

  return {
    cabinetId: activeCab,
    shelfNumber: activeShelf,
    locationDiffersFromActive,
    previousLocationLabel: prevParts.length > 0 ? prevParts.join(" ") : null,
  };
}

/**
 * Only attach a fallback location from existing-set context when NEITHER default cabinet
 * NOR default shelf was provided on the incoming queue item (e.g. from Mobile locked-shelf relay).
 */
export function shouldAttachSetFallbackLocation(
  defaultCabinetId: number | null | undefined,
  defaultShelfNumber: number | null | undefined
): boolean {
  const hasCab = defaultCabinetId != null && Number(defaultCabinetId) > 0;
  const hasShelf = defaultShelfNumber != null && Number(defaultShelfNumber) > 0;
  return !hasCab && !hasShelf;
}

/**
 * Resolves the effective review location for an AI queue item.
 * Any explicit default_cabinet_id / default_shelf_number strictly wins and prevents
 * extracted set-context location fields from bleeding in.
 */
export function resolveQueueItemLocationWithSetContext(input: {
  defaultCabinetId: number | null | undefined;
  defaultShelfNumber: number | null | undefined;
  extractedCabinetId?: number | null | undefined;
  extractedShelfNumber?: number | null | undefined;
}): {
  cabinetId: number | null;
  shelfNumber: number | null;
} {
  const hasDefaultCab = input.defaultCabinetId != null && Number(input.defaultCabinetId) > 0;
  const hasDefaultShelf = input.defaultShelfNumber != null && Number(input.defaultShelfNumber) > 0;
  if (hasDefaultCab || hasDefaultShelf) {
    return {
      cabinetId: hasDefaultCab ? Number(input.defaultCabinetId) : null,
      shelfNumber: hasDefaultShelf ? Number(input.defaultShelfNumber) : null,
    };
  }
  return {
    cabinetId: input.extractedCabinetId != null && Number(input.extractedCabinetId) > 0 ? Number(input.extractedCabinetId) : null,
    shelfNumber: input.extractedShelfNumber != null && Number(input.extractedShelfNumber) > 0 ? Number(input.extractedShelfNumber) : null,
  };
}
