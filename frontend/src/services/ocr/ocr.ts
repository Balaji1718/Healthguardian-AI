import type { MedicalResult } from "@/models";

/**
 * Local, on-device OCR. Nothing is uploaded to a third-party OCR service.
 *
 * TODO (limitation): browser OCR works well for clear printed/digital reports.
 * Handwritten notes, low-quality scans and unusual hospital layouts may extract
 * poorly — which is exactly why every extracted value must be user-verified.
 */

export const LOW_TEXT_CHAR_THRESHOLD = 20;
export const MAX_SCANNED_OCR_PAGES = 20;

export interface OcrPageText {
  page: number;
  text: string;
  confidence: number | null;
  isScannedOrLowText?: boolean;
}

export interface OcrOutcome {
  pages: OcrPageText[];
  candidates: ExtractedCandidate[];
  pageCount: number;
  isScannedOrLowText?: boolean;
  scannedWarning?: string;
}

export interface ExtractedCandidate extends Omit<MedicalResult, "userVerified"> {
  userVerified: boolean;
}

async function pdfToText(blob: Blob): Promise<OcrPageText[]> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pages: OcrPageText[] = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ("str" in it ? (it as { str: string }).str : ""))
        .join(" ")
        .replace(/\s{2,}/g, " ");
      pages.push({ page: i, text, confidence: text.trim().length > 40 ? 0.99 : 0.3 });
      page.cleanup();
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

async function imageToText(
  input: Blob | HTMLCanvasElement,
  onProgress?: (p: number) => void,
  page = 1,
): Promise<OcrPageText[]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress?.(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(input);
    return [{ page, text: data.text, confidence: (data.confidence ?? 0) / 100 }];
  } finally {
    await worker.terminate();
  }
}

async function pdfCanvasFallback(
  blob: Blob,
  onProgress?: (p: number) => void,
  targetPages?: number[],
): Promise<OcrPageText[]> {
  if (typeof document === "undefined") return [];
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pageList =
    Array.isArray(targetPages) && targetPages.length > 0
      ? targetPages
          .filter((p) => Number.isInteger(p) && p >= 1 && p <= pdf.numPages)
          .slice(0, MAX_SCANNED_OCR_PAGES)
      : Array.from({ length: Math.min(pdf.numPages, MAX_SCANNED_OCR_PAGES) }, (_, idx) => idx + 1);
  const out: OcrPageText[] = [];
  try {
    for (let idx = 0; idx < pageList.length; idx++) {
      const pageNum = pageList[idx]!;
      const page = await pdf.getPage(pageNum);
      const canvas = document.createElement("canvas");
      try {
        const viewport = page.getViewport({ scale: 1.5 });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const [ocrPage] = await imageToText(
          canvas,
          (p) => onProgress?.((idx + p) / pageList.length),
          pageNum,
        );
        if (ocrPage) {
          out.push({
            ...ocrPage,
            isScannedOrLowText: ocrPage.text.trim().length < LOW_TEXT_CHAR_THRESHOLD,
          });
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }
    return out;
  } finally {
    await loadingTask.destroy();
  }
}

export interface RunOcrDeps {
  pdfToText?: (blob: Blob) => Promise<OcrPageText[]>;
  pdfCanvasFallback?: (
    blob: Blob,
    onProgress?: (p: number) => void,
    targetPages?: number[],
  ) => Promise<OcrPageText[]>;
  imageToText?: (blob: Blob, onProgress?: (p: number) => void) => Promise<OcrPageText[]>;
}

export async function runOcr(
  blob: Blob,
  mimeType: string,
  onProgress?: (p: number) => void,
  deps: RunOcrDeps = {},
): Promise<OcrOutcome> {
  let pages: OcrPageText[] = [];
  let isScannedOrLowText = false;
  let scannedWarning: string | undefined;

  if (mimeType === "application/pdf") {
    const extractPdf = deps.pdfToText ?? pdfToText;
    pages = await extractPdf(blob);
    const fallbackFn = deps.pdfCanvasFallback ?? pdfCanvasFallback;

    if (pages.length === 0) {
      isScannedOrLowText = true;
      const fallbackPages = await fallbackFn(blob, onProgress).catch(() => []);
      if (fallbackPages.some((p) => p.text.trim().length >= LOW_TEXT_CHAR_THRESHOLD)) {
        pages = fallbackPages;
      } else {
        pages = [{ page: 1, text: "", confidence: 0, isScannedOrLowText: true }];
        scannedWarning =
          "Scanned or image-only PDF detected with little readable text. Please review and enter values manually.";
      }
    } else {
      const lowTextPages = pages.filter((p) => p.text.trim().length < LOW_TEXT_CHAR_THRESHOLD);
      if (lowTextPages.length > 0) {
        isScannedOrLowText = true;
        const lowTextPageNumbers = lowTextPages.map((p) => p.page);
        const fallbackPages = await fallbackFn(blob, onProgress, lowTextPageNumbers).catch(
          () => [],
        );
        const fallbackByPage = new Map(fallbackPages.map((fp) => [fp.page, fp]));
        pages = pages.map((p) => {
          if (p.text.trim().length >= LOW_TEXT_CHAR_THRESHOLD) return p;
          const recovered = fallbackByPage.get(p.page);
          if (recovered && recovered.text.trim().length >= LOW_TEXT_CHAR_THRESHOLD) {
            return { ...recovered, isScannedOrLowText: true };
          }
          return { ...p, isScannedOrLowText: true };
        });
        if (pages.some((p) => p.text.trim().length < LOW_TEXT_CHAR_THRESHOLD)) {
          scannedWarning =
            "Scanned or image-only PDF page(s) detected with little readable text. Please review and enter values manually.";
        }
      }
    }
  } else {
    const extractImg = deps.imageToText ?? ((b, cb) => imageToText(b, cb, 1));
    pages = await extractImg(blob, onProgress);
    if (pages.every((p) => p.text.trim().length < LOW_TEXT_CHAR_THRESHOLD)) {
      isScannedOrLowText = true;
      scannedWarning =
        "Low readable text detected in this image. Please verify or enter values manually.";
    }
  }
  const candidates = pages.flatMap((p) => extractResults(p.text, p.page, p.confidence));
  return {
    pages,
    candidates,
    pageCount: pages.length,
    isScannedOrLowText,
    ...(scannedWarning ? { scannedWarning } : {}),
  };
}

const UNIT_RX =
  "(mg/dL|mg/dl|g/dL|g/dl|mmol/L|mmol/l|IU/mL|IU/ml|U/L|u/l|ng/mL|ng/ml|pg/mL|µg/dL|mcg/dL|%|mmHg|cells/µL|10\\^3/µL|/µL|fL|pg)";

/**
 * Line-oriented parser for typical printed lab tables:
 *   "Haemoglobin  13.4  g/dL  13.0 - 17.0"
 * Original textual values ("Negative", ">200", "1+") are always preserved.
 */
export function extractResults(
  text: string,
  page: number,
  confidence: number | null,
): ExtractedCandidate[] {
  const out: ExtractedCandidate[] = [];
  const lines = text
    .split(/\r?\n|(?<=\))\s{2,}/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3 && l.length < 200);

  const rx = new RegExp(
    `^([A-Za-z][A-Za-z0-9 ()\\-\\./%,'+]{2,45}?)[\\s:.\\-]+((?:[<>]=?\\s?)?\\d+(?:\\.\\d+)?|Negative|Positive|Trace|Nil|Absent|Present|Reactive|Non-Reactive|\\d\\+)\\s*${UNIT_RX}?\\s*(.*)$`,
    "i",
  );

  for (const line of lines) {
    const m = rx.exec(line);
    if (!m) continue;
    const testName = (m[1] ?? "").replace(/\s+/g, " ").trim();
    const resultValue = (m[2] ?? "").replace(/\s+/g, "");
    const unit = m[3] ?? "";
    const tail = (m[4] ?? "").trim();
    if (!testName || /^(page|patient|name|age|sex|date|report|ref|doctor|lab)\b/i.test(testName))
      continue;

    const numeric = /^\d+(\.\d+)?$/.test(resultValue) ? Number(resultValue) : null;
    const range = /(\d+(?:\.\d+)?)\s*[-–to]{1,2}\s*(\d+(?:\.\d+)?)/.exec(tail);

    out.push({
      testName,
      resultValue,
      numericValue: numeric,
      unit,
      referenceLow: range ? Number(range[1]) : null,
      referenceHigh: range ? Number(range[2]) : null,
      // Never fabricate a reference range — keep whatever the lab printed.
      referenceText: tail || "",
      flag: computeFlag(numeric, range ? Number(range[1]) : null, range ? Number(range[2]) : null),
      ocrConfidence: confidence,
      sourcePage: page,
      userVerified: false,
    });
  }
  // de-duplicate by test name (first occurrence wins)
  const seen = new Set<string>();
  return out.filter((c) => {
    const k = c.testName.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function computeFlag(value: number | null, low: number | null, high: number | null): string {
  if (value === null || (low === null && high === null)) return "unknown";
  if (low !== null && value < low) return "low";
  if (high !== null && value > high) return "high";
  return "normal";
}
