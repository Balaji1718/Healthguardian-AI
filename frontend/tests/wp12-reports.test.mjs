import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { z } from "zod";

function loadTs(relPath, mocks = {}) {
  const fullPath = path.resolve("frontend/src", relPath);
  const src = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "module", "require", outputText);
  fn(mod.exports, mod, (spec) => {
    if (spec in mocks) return mocks[spec];
    throw new Error(`Unexpected require(${spec}) in ${relPath}`);
  });
  return mod.exports;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

test("WP-12: UID-scoped report drafts survive reload, isolate users, and clear on verify/shared logout", () => {
  const origStorage = globalThis.localStorage;
  const store = createMemoryStorage();
  globalThis.localStorage = store;
  try {
    const draftsA = loadTs("features/reports/reportDrafts.ts");
    draftsA.saveReportDraft("user-a", {
      uid: "user-a",
      reportId: "rep-1",
      reportTitle: "CBC Panel",
      reportType: "blood_test",
      reportDate: "2026-12-20",
      localFileId: "user-a_file_1",
      candidates: [
        {
          testName: "Hemoglobin",
          resultValue: "14.1",
          numericValue: 14.1,
          unit: "g/dL",
          flag: "normal",
          userVerified: false,
          sourcePage: 1,
        },
      ],
      sections: ["Hematology"],
      warnings: [],
      updatedAt: 1,
    });

    // Simulate browser reload by loading a fresh module instance reading from the same localStorage
    const draftsReloaded = loadTs("features/reports/reportDrafts.ts");
    const loadedA = draftsReloaded.getReportDraft("user-a", "rep-1");
    assert.ok(loadedA);
    assert.equal(loadedA.reportTitle, "CBC Panel");
    assert.equal(loadedA.candidates.length, 1);

    // User B cannot read User A's draft
    assert.equal(draftsReloaded.getReportDraft("user-b", "rep-1"), null);
    assert.equal(draftsReloaded.listReportDrafts("user-b").length, 0);

    // Delete draft on verification
    draftsReloaded.deleteReportDraft("user-a", "rep-1");
    assert.equal(draftsReloaded.getReportDraft("user-a", "rep-1"), null);
    assert.equal(draftsReloaded.listReportDrafts("user-a").length, 0);

    // Shared-mode cleanup clears all drafts for that UID
    draftsReloaded.saveReportDraft("user-a", {
      uid: "user-a",
      reportId: "rep-2",
      reportTitle: "Lipid Panel",
      reportType: "blood_test",
      reportDate: "2026-12-21",
      localFileId: "user-a_file_2",
      candidates: [],
      sections: [],
      warnings: [],
      updatedAt: 2,
    });
    draftsReloaded.clearAllReportDrafts("user-a");
    assert.equal(draftsReloaded.listReportDrafts("user-a").length, 0);
  } finally {
    globalThis.localStorage = origStorage;
  }
});

test("WP-12: scanned/low-text PDF detection triggers fallback & manual warning, and useRemote=false makes 0 network calls", async () => {
  const ocr = loadTs("services/ocr/ocr.ts");
  let fallbackCalls = 0;

  // 1. Scanned PDF (< 20 chars) where canvas fallback yields readable text
  const resWithFallback = await ocr.runOcr(new Blob(["%PDF-1.4"]), "application/pdf", undefined, {
    pdfToText: async () => [{ page: 1, text: "  ", confidence: 0.3 }],
    pdfCanvasFallback: async () => {
      fallbackCalls++;
      return [{ page: 1, text: "Haemoglobin 13.8 g/dL 13.0 - 17.0", confidence: 0.91 }];
    },
  });
  assert.equal(fallbackCalls, 1);
  assert.equal(resWithFallback.isScannedOrLowText, true);
  assert.equal(resWithFallback.candidates.length, 1);
  assert.equal(resWithFallback.candidates[0].testName, "Haemoglobin");

  // 2. Scanned PDF where fallback also yields empty text -> explicit warning for manual entry
  const resEmptyFallback = await ocr.runOcr(new Blob(["%PDF-1.4"]), "application/pdf", undefined, {
    pdfToText: async () => [{ page: 1, text: "", confidence: 0.1 }],
    pdfCanvasFallback: async () => [],
  });
  assert.equal(resEmptyFallback.isScannedOrLowText, true);
  assert.ok(resEmptyFallback.scannedWarning && resEmptyFallback.scannedWarning.length > 10);
  assert.equal(resEmptyFallback.candidates.length, 0);

  // 3. useRemote === false makes 0 network calls in understandMedicalReport
  let networkCalls = 0;
  const docMod = loadTs("services/ai/document-understanding.ts", {
    "@/services/ai/request": {
      aiFetch: async () => {
        networkCalls++;
        throw new Error("Should not call remote AI when useRemote=false");
      },
    },
  });
  const docRes = await docMod.understandMedicalReport(
    resWithFallback.pages,
    { reportTitle: "Blood Panel", reportType: "blood_test", reportDate: "2026-12-20" },
    false,
  );
  assert.equal(networkCalls, 0);
  assert.equal(docRes.provider, "local_heuristic_fallback");
  assert.ok(docRes.candidates.length >= 1);
});

test("WP-12: reportMetaSchema & extractResults preserve qualitative/censored values and reject invalid metadata", () => {
  const { reportMetaSchema } = loadTs("core/validation/schemas.ts", { zod: { z } });
  const ocr = loadTs("services/ocr/ocr.ts");

  assert.equal(
    reportMetaSchema.safeParse({ reportTitle: "", reportType: "blood_test", reportDate: "2026-12-20" })
      .success,
    false,
  );
  assert.equal(
    reportMetaSchema.safeParse({ reportTitle: "CBC", reportType: "blood_test", reportDate: "" }).success,
    false,
  );
  assert.equal(
    reportMetaSchema.safeParse({
      reportTitle: "Annual Panel",
      reportType: "blood_test",
      reportDate: "2026-12-20",
    }).success,
    true,
  );

  const extracted = ocr.extractResults(
    "CRP <0.5 mg/dL 0.0 - 5.0\nHepatitis B Surface Antigen Negative",
    1,
    0.95,
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].resultValue, "<0.5");
  assert.equal(extracted[0].numericValue, null);
  assert.equal(extracted[1].resultValue, "Negative");
  assert.equal(extracted[1].numericValue, null);
});

test("WP12-R002: mixed digital + scanned PDF runs fallback only on low-text pages and merges in order", async () => {
  const ocr = loadTs("services/ocr/ocr.ts");
  let capturedTargets = null;

  const res = await ocr.runOcr(new Blob(["%PDF-1.4"]), "application/pdf", undefined, {
    pdfToText: async () => [
      { page: 1, text: "Haemoglobin 14.2 g/dL 13.0 - 17.0", confidence: 0.99 },
      { page: 2, text: "   ", confidence: 0.2 },
    ],
    pdfCanvasFallback: async (_blob, _onProg, targetPages) => {
      capturedTargets = targetPages;
      return [{ page: 2, text: "Platelets 240 10^3/µL 150 - 400", confidence: 0.9 }];
    },
  });

  assert.deepStrictEqual(capturedTargets, [2]);
  assert.equal(res.isScannedOrLowText, true);
  assert.equal(res.scannedWarning, undefined);
  assert.equal(res.pages.length, 2);
  assert.equal(res.pages[0].page, 1);
  assert.match(res.pages[0].text, /Haemoglobin/);
  assert.equal(res.pages[1].page, 2);
  assert.match(res.pages[1].text, /Platelets/);
  assert.equal(res.candidates.length, 2);
  assert.equal(res.candidates[0].testName, "Haemoglobin");
  assert.equal(res.candidates[1].testName, "Platelets");
});

test("WP12-R003 & WP12-R001: clearSharedDeviceLocalState purges user drafts only, and invalidateReportRelatedQueries invalidates results", async () => {
  const origStorage = globalThis.localStorage;
  const store = createMemoryStorage();
  globalThis.localStorage = store;
  try {
    const drafts = loadTs("features/reports/reportDrafts.ts");
    drafts.saveReportDraft("user-a", {
      uid: "user-a",
      reportId: "rep-a",
      reportTitle: "A",
      reportType: "blood_test",
      reportDate: "2026-12-20",
      localFileId: "f-a",
      candidates: [],
      sections: [],
      warnings: [],
      updatedAt: 1,
    });
    drafts.saveReportDraft("user-b", {
      uid: "user-b",
      reportId: "rep-b",
      reportTitle: "B",
      reportType: "blood_test",
      reportDate: "2026-12-20",
      localFileId: "f-b",
      candidates: [],
      sections: [],
      warnings: [],
      updatedAt: 1,
    });

    const authMod = loadTs("services/firebase/auth.ts", {
      "firebase/auth": {
        browserLocalPersistence: {},
        browserSessionPersistence: {},
        createUserWithEmailAndPassword: async () => ({}),
        EmailAuthProvider: { credential: () => ({}) },
        reauthenticateWithCredential: async () => {},
        sendPasswordResetEmail: async () => {},
        setPersistence: async () => {},
        signInWithEmailAndPassword: async () => ({}),
        signOut: async () => {},
      },
      "firebase/firestore": {
        clearIndexedDbPersistence: async () => {},
        terminate: async () => {},
      },
      "./config": { getDb: () => ({}), getFirebaseAuth: () => ({ currentUser: null }) },
      "./repositories": { ensureUserRoot: async () => {} },
      "@/services/localStorage/documents": {
        cacheClear: async () => {},
        deleteAllLocalDocuments: async () => {},
      },
      "@/services/localStorage/folderAccess": { removeFolderHandle: async () => {} },
      "@/services/localStorage/deviceMode": {
        clearDeviceModeForUser: () => {},
        clearPendingDeviceMode: () => {},
        getDeviceMode: () => "shared",
        setDeviceMode: () => {},
        setPendingDeviceMode: () => {},
      },
      "@/services/notifications/webPush": { unsubscribeWebPush: async () => {} },
      "@/features/checkin/pending": {
        getSyncQueue: () => ({ listForUser: async () => [], remove: async () => {} }),
      },
    });

    await authMod.clearSharedDeviceLocalState("user-a");
    assert.equal(store.getItem("hg:report-drafts:user-a"), null);
    assert.equal(store.getItem("hg:report-draft:user-a:rep-a"), null);
    assert.ok(store.getItem("hg:report-drafts:user-b"));
    assert.ok(store.getItem("hg:report-draft:user-b:rep-b"));
  } finally {
    globalThis.localStorage = origStorage;
  }

  const { invalidateReportRelatedQueries } = loadTs("features/health/queryKeys.ts");
  const invalidatedKeys = [];
  const fakeQc = {
    invalidateQueries: async ({ queryKey }) => {
      invalidatedKeys.push(queryKey);
    },
  };
  await invalidateReportRelatedQueries(fakeQc, "user-a");
  assert.ok(
    invalidatedKeys.some((k) => Array.isArray(k) && k[0] === "results" && k[1] === "user-a"),
    "invalidateReportRelatedQueries must invalidate ['results', uid]",
  );
});
