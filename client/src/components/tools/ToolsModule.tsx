import React, { Suspense, lazy } from "react";
import { Wrench } from "lucide-react";
import { EmbeddingBackfillCard } from "./EmbeddingBackfillCard.tsx";
import { DataQualityPanel } from "./DataQualityPanel.tsx";
import { LegacyImportVerifyCard } from "./LegacyImportVerifyCard.tsx";
import type { CabinetRow } from "../../types.ts";

const SmartCsvPatchPanel = lazy(() =>
  import("../SmartCsvPatchPanel.tsx").then((m) => ({ default: m.SmartCsvPatchPanel }))
);
const NormalizationCenterPanel = lazy(() =>
  import("../NormalizationCenterPanel.tsx").then((m) => ({ default: m.NormalizationCenterPanel }))
);
const CategoryTaxonomyPanel = lazy(() =>
  import("./CategoryTaxonomyPanel.tsx").then((m) => ({ default: m.CategoryTaxonomyPanel }))
);

interface ToolsModuleProps {
  cabinets?: CabinetRow[];
  smartCsvFilteredBarcodes: string[] | null;
  smartCsvFocusNonce: number;
  catalogBookRevision?: number;
  onOpenBookByBarcode: (barcode: string, edit?: boolean) => void;
  onCatalogUpdated: () => Promise<void>;
  onOpenLabelsForShelf?: (cabinetCode?: string, shelfNumber?: number) => void;
}

export const ToolsModule: React.FC<ToolsModuleProps> = ({
  cabinets = [],
  smartCsvFilteredBarcodes,
  smartCsvFocusNonce,
  catalogBookRevision = 0,
  onOpenBookByBarcode,
  onCatalogUpdated,
  onOpenLabelsForShelf,
}) => {
  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Wrench className="w-6 h-6 text-[var(--otzar-accent)]" />
          <span>כלים וטיוב נתונים</span>
        </h1>
        <p className="text-sm text-[var(--otzar-text-muted)] mt-0.5">
          בדיקת כפילויות ומיקומים חסרים, השלמת חתימות חיפוש סמנטי, סריקה ועדכון CSV חכם, ומרכז האחדת ערכים.
        </p>
      </div>

      <LegacyImportVerifyCard
        cabinets={cabinets}
        onCatalogUpdated={onCatalogUpdated}
        onOpenLabelsForShelf={onOpenLabelsForShelf}
      />
      <EmbeddingBackfillCard />

      <DataQualityPanel
        onOpenBookByBarcode={onOpenBookByBarcode}
        onCatalogUpdated={onCatalogUpdated}
      />

      <Suspense fallback={<div className="py-4 text-sm text-[var(--otzar-text-muted)]">טוען כלי טיוב...</div>}>
        <SmartCsvPatchPanel
          initialFilteredBarcodes={smartCsvFilteredBarcodes}
          focusNonce={smartCsvFocusNonce}
          onCatalogUpdated={onCatalogUpdated}
        />
        <CategoryTaxonomyPanel
          onCatalogUpdated={onCatalogUpdated}
          onOpenBookByBarcode={onOpenBookByBarcode}
          catalogBookRevision={catalogBookRevision}
        />
        <NormalizationCenterPanel onCatalogUpdated={onCatalogUpdated} />
      </Suspense>
    </div>
  );
};
