// Re-export Facade preserving full backwards compatibility for Desktop and Mobile imports.
// Implementation split across focused single-responsibility modules under shared/torah/.

export {
  hebrewGematriya,
  numberToHebrewGematriya,
  parseVolumeNotationRules,
  parseRomanNumeral,
  TORAH_CANONICAL_ENTRIES,
  torahSubSeriesRank,
  torahNaturalVolumeRank,
  torahNaturalVolumeSort,
  extractVolumeNumberIndex,
  type VolumeNotationRule,
} from "./gematriaAndCanon.ts";

export {
  compareSetBooks,
  compareSetBooksByVolume,
  compareCatalogBooksByVolume,
  compareCatalogBooksByVolumeDesc,
  type SetSortableBook,
  type CatalogSortableBook,
} from "./setSorting.ts";

export {
  isCanonicalHebrewNumeralLetters,
  parseHebrewOrArabicNumber,
  parseCoverageRangesDetailed,
  parseCoverageRanges,
  extractQueryCoverageTargets,
  matchCoverageRange,
  formatHebrewNumeralWithPunctuation,
  inferDominantCoverageUnit,
  normalizeCoverageRange,
  type CoverageUnit,
  type ParsedCoverageSegment,
  type CoverageQueryTarget,
  type CoverageMatchResult,
  type DetailedCoverageSegment,
} from "./coverageParsing.ts";

export {
  buildMissingVolumeLabel,
  makeMissingVolumeIgnoreKey,
  makeCoverageAnomalyIgnoreKey,
  inferVolumesFromCoverage,
  detectCoverageAnomaliesForSet,
  detectBookCoverageTypoWarnings,
  computeMissingSetSlots,
  isVolumeAlreadyInTitle,
  shouldSuppressSingleVolumeLabel,
  deriveTitleFromSetTemplate,
  type MissingVolumeSlot,
  type CoverageBookInput,
  type CoverageVolumeSuggestion,
  type CoverageAnomalyKind,
  type CoverageAnomalyWarning,
  type TitleTemplateDerivationParams,
} from "./coverageInference.ts";

export {
  DISPLAY_FIELD_OPTIONS,
  DEFAULT_DISPLAY_LAYOUT_RULE,
  DEFAULT_BOOK_DISPLAY_LAYOUT,
  normalizeSetOverrideKey,
  sanitizeBookDisplayLayoutConfig,
  findSetDisplayOverride,
  formatDisplayFieldValue,
  formatBookDisplayParts,
  type DisplayFieldKey,
  type DisplayFieldOption,
  type DisplayLayoutRule,
  type SetDisplayOverrideRule,
  type BookDisplayLayoutConfig,
  type DisplayFormatBookInput,
  type FormattedBookDisplayParts,
} from "./bookDisplayLayout.ts";

export {
  RABBINIC_HONORIFIC_TOKENS,
  cleanRabbinicTitles,
  normalizeAuthorFilterKey,
  normalizeAuthorsList,
  parseAuthorsJson,
  serializeAuthorsJson,
  joinAuthorsDisplay,
  resolveBookAuthors,
  isMultiAuthorBook,
  normalizeTitlesList,
  parseTitlesJson,
  serializeTitlesJson,
  joinTitlesDisplay,
  resolveBookTitles,
  isMultiTitleBook,
  formatExtraTitlesDisplay,
  normalizeCategoriesList,
  parseCategoriesJson,
  serializeCategoriesJson,
  joinCategoriesDisplay,
  resolveBookCategories,
  isMultiCategoryBook,
  hasAuthorHonorificOrGenericPrefix,
  hasAuthorHonorificSuffix,
  pickPreferredUnifiedAuthorLabel,
  extractPartOrVolumeIndex,
  stripOverlappingVolumeFromTitle,
  detectRedundantTitleOverlap,
  dedupeRedundantTitles,
} from "./multiFieldNormalizers.ts";

export {
  computeCabinetCapacityMetrics,
  type CabinetCapacityDefaults,
  type CabinetCapacityInput,
  type CabinetCapacityMetrics,
} from "./cabinetCapacity.ts";
