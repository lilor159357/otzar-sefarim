import type { Express } from "express";
import type { DbClient } from "../db/adapter.ts";
import { requireAdmin } from "../auth/adminAuth.ts";
import { normalizeAiCsvStatus } from "../../shared/aiCsvStatus.ts";
import { applyPendingProposals, previewPendingProposals } from "./csvPatch.ts";
import {
  dismissPendingProposals,
  getPendingProposalsSummary,
  setSingleBookAiCsvStatus,
} from "./csvPendingProposalsStore.ts";

export function registerCsvPendingProposalRoutes(
  app: Express,
  db: DbClient,
  dataDir: string,
  onCatalogMutated?: () => void
): void {
  app.get("/api/maintenance/csv-patch/pending", requireAdmin, (_req, res) => {
    try {
      res.json(getPendingProposalsSummary(db));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "שגיאה בטעינת רשימת הממתינים לאישור" });
    }
  });

  app.post("/api/maintenance/csv-patch/pending/preview", requireAdmin, (req, res) => {
    try {
      const { allowOperationalFields } = req.body || {};
      const result = previewPendingProposals(db, {
        allowOperationalFields: Boolean(allowOperationalFields),
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בטעינת תצוגה מקדימה של ממתינים" });
    }
  });

  app.post("/api/maintenance/csv-patch/pending/apply", requireAdmin, (req, res) => {
    try {
      const {
        selectedBarcodes,
        selectedColumns,
        selectedCellsByBarcode,
        approvedZeroDiffBarcodes,
        pendingReviewByBarcode,
        protectEmptyByColumn,
        allowOperationalFields,
      } = req.body || {};
      const result = applyPendingProposals(db, dataDir, {
        selectedBarcodes: Array.isArray(selectedBarcodes) ? selectedBarcodes : undefined,
        selectedColumns: Array.isArray(selectedColumns) ? selectedColumns : undefined,
        selectedCellsByBarcode:
          selectedCellsByBarcode && typeof selectedCellsByBarcode === "object" && !Array.isArray(selectedCellsByBarcode)
            ? selectedCellsByBarcode
            : undefined,
        approvedZeroDiffBarcodes: Array.isArray(approvedZeroDiffBarcodes) ? approvedZeroDiffBarcodes : undefined,
        pendingReviewByBarcode:
          pendingReviewByBarcode && typeof pendingReviewByBarcode === "object" && !Array.isArray(pendingReviewByBarcode)
            ? pendingReviewByBarcode
            : undefined,
        protectEmptyByColumn: protectEmptyByColumn && typeof protectEmptyByColumn === "object" ? protectEmptyByColumn : undefined,
        allowOperationalFields: Boolean(allowOperationalFields),
        onCatalogMutated,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בהחלת הממתינים לאישור" });
    }
  });

  app.post("/api/maintenance/csv-patch/pending/dismiss", requireAdmin, (req, res) => {
    try {
      const barcodes = Array.isArray(req.body?.barcodes)
        ? req.body.barcodes.map((x: unknown) => String(x || "").trim()).filter(Boolean)
        : [];
      const nextStatus = req.body?.nextStatus === "checked" ? "checked" : "unchecked";
      const result = dismissPendingProposals(db, barcodes, nextStatus, onCatalogMutated);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בהסרת ספרים מרשימת ההמתנה" });
    }
  });

  app.post("/api/maintenance/csv-patch/book-status", requireAdmin, (req, res) => {
    try {
      const barcode = String(req.body?.barcode || "").trim();
      const status = normalizeAiCsvStatus(req.body?.status, null);
      const result = setSingleBookAiCsvStatus(db, barcode, status, onCatalogMutated);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "שגיאה בעדכון סטטוס בדיקת AI CSV" });
    }
  });
}
