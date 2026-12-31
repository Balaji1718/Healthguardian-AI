import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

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

function getLeafEntries(obj, prefix = "") {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out.push(...getLeafEntries(v, key));
    } else {
      out.push([key, v]);
    }
  }
  return out;
}

test("WP-16: en/ta/hi locales have 100% key parity and localized WP-05/WP-16 copy", () => {
  const en = JSON.parse(readFileSync(path.resolve("frontend/src/locales/en.json"), "utf8"));
  const ta = JSON.parse(readFileSync(path.resolve("frontend/src/locales/ta.json"), "utf8"));
  const hi = JSON.parse(readFileSync(path.resolve("frontend/src/locales/hi.json"), "utf8"));

  const enMap = new Map(getLeafEntries(en));
  const taMap = new Map(getLeafEntries(ta));
  const hiMap = new Map(getLeafEntries(hi));

  for (const [key, enVal] of enMap.entries()) {
    assert.equal(typeof enVal, "string");
    assert.ok(String(enVal).trim().length > 0, `Empty en value for ${key}`);
    assert.equal(typeof taMap.get(key), "string", `Missing ta key: ${key}`);
    assert.ok(String(taMap.get(key)).trim().length > 0, `Empty ta value for ${key}`);
    assert.equal(typeof hiMap.get(key), "string", `Missing hi key: ${key}`);
    assert.ok(String(hiMap.get(key)).trim().length > 0, `Empty hi value for ${key}`);
  }

  const wp16Prefixes = [
    "a11y.",
    "deviceMode.",
    "unsyncedLogout.",
    "reportsUi.",
    "guidePrompt.",
    "backupUi.",
    "trackersUi.",
    "dashboardUi.",
  ];
  for (const [key, enVal] of enMap.entries()) {
    if (!wp16Prefixes.some((p) => key.startsWith(p))) continue;
    assert.notEqual(taMap.get(key), enVal, `ta key ${key} must not remain an English stub`);
    assert.notEqual(hiMap.get(key), enVal, `hi key ${key} must not remain an English stub`);
  }
});

test("WP-16: store setLanguage synchronizes document.documentElement.lang", () => {
  const prevDocument = globalThis.document;
  const docEl = { lang: "en" };
  globalThis.document = { documentElement: docEl };
  try {
    const { useAppStore } = loadTs("store/app.ts", {
      zustand: {
        create: (initializer) => {
          let state = {};
          const set = (partial) => {
            state = { ...state, ...(typeof partial === "function" ? partial(state) : partial) };
          };
          state = initializer(set);
          return { getState: () => state };
        },
      },
    });
    useAppStore.getState().setLanguage("ta");
    assert.equal(docEl.lang, "ta");
    useAppStore.getState().setLanguage("hi");
    assert.equal(docEl.lang, "hi");
    useAppStore.getState().setLanguage("en");
    assert.equal(docEl.lang, "en");
  } finally {
    globalThis.document = prevDocument;
  }
});

test("WP-16: Guide data accurately reflects OAD-005, local-only PDFs, device mode & AES-256-GCM backup", () => {
  const src = readFileSync(path.resolve("frontend/src/features/guide/guide-data.ts"), "utf8");
  assert.match(src, /OAD-005 Non-Diagnostic Notice/);
  assert.match(src, /Trusted vs\. Shared Device Mode/);
  assert.match(src, /AES-256-GCM encrypted backup/);
  assert.match(src, /never uploaded to remote servers/);
});

test("WP-16: WCAG 2.1 AA landmarks & WP05-OBS-005 localized keys are wired", () => {
  const appShell = readFileSync(
    path.resolve("frontend/src/components/layout/AppShell.tsx"),
    "utf8",
  );
  assert.match(appShell, /href="#main-content"/);
  assert.match(appShell, /<main id="main-content"/);
  assert.match(appShell, /aria-current=/);
  assert.match(appShell, /aria-expanded=/);
  assert.match(appShell, /aria-controls="app-sidebar-drawer"/);
  assert.match(appShell, /e\.key === "Escape"/);
  assert.match(appShell, /t\("unsyncedLogout\.title"\)/);

  const authSrc = readFileSync(path.resolve("frontend/src/routes/auth.tsx"), "utf8");
  assert.match(authSrc, /t\("deviceMode\.sharedTitle"\)/);

  const settingsSrc = readFileSync(path.resolve("frontend/src/routes/app/settings.tsx"), "utf8");
  assert.match(settingsSrc, /t\("deviceMode\.settingsTitle"\)/);

  const reportsSrc = readFileSync(path.resolve("frontend/src/routes/app/reports.tsx"), "utf8");
  assert.match(reportsSrc, /t\("reportsUi\.localStorageBanner"\)/);

  const promptSrc = readFileSync(
    path.resolve("frontend/src/features/guide/NewUserGuidePrompt.tsx"),
    "utf8",
  );
  assert.match(promptSrc, /t\("guidePrompt\.title"\)/);
});

test("WP-16 / WP09-OBS-002: resolveHistoryDateWindow custom preset uses UTC civil-day boundaries", () => {
  const { resolveHistoryDateWindow } = loadTs("features/health/historyHelpers.ts");
  const win = resolveHistoryDateWindow("custom", "2026-12-10", "2026-12-20");
  assert.equal(win.ok, true);
  assert.equal(win.startDate.toISOString(), "2026-12-10T00:00:00.000Z");
  assert.equal(win.endDate.toISOString(), "2026-12-20T23:59:59.999Z");
  const checkinUtc = new Date("2026-12-10T00:00:00.000Z");
  assert.ok(checkinUtc >= win.startDate && checkinUtc <= win.endDate);
});

test("WP-16: WP16-R001 tour.steps (1..11) & guide-data have zero stale pre-Phase-4 claims", () => {
  const guideDataSrc = readFileSync(
    path.resolve("frontend/src/features/guide/guide-data.ts"),
    "utf8",
  );
  assert.equal(/General Health Score/i.test(guideDataSrc), false);
  assert.equal(/with a single click/i.test(guideDataSrc), false);

  for (const lang of ["en", "ta", "hi"]) {
    const dict = JSON.parse(
      readFileSync(path.resolve(`frontend/src/locales/${lang}.json`), "utf8"),
    );
    const stepKeys = Object.keys(dict.tour.steps).sort((a, b) => Number(a) - Number(b));
    assert.deepEqual(stepKeys, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);
    assert.equal(dict.tour.steps["12"], undefined);
    const serialized = JSON.stringify(dict.tour.steps);
    assert.equal(/General Health Score/i.test(serialized), false);
    assert.equal(/Specialist Guidance/i.test(dict.tour.steps["10"].title), false);
  }
  const en = JSON.parse(readFileSync(path.resolve("frontend/src/locales/en.json"), "utf8"));
  assert.match(en.tour.steps["10"].title, /Support/);
  assert.match(en.tour.steps["11"].title, /Help & Guide/);
});

test("WP-16: WP16-R002/R003 static t(...) keys exist across en/ta/hi and auth/modal a11y wired", () => {
  const en = JSON.parse(readFileSync(path.resolve("frontend/src/locales/en.json"), "utf8"));
  const ta = JSON.parse(readFileSync(path.resolve("frontend/src/locales/ta.json"), "utf8"));
  const hi = JSON.parse(readFileSync(path.resolve("frontend/src/locales/hi.json"), "utf8"));
  const enMap = new Map(getLeafEntries(en));
  const taMap = new Map(getLeafEntries(ta));
  const hiMap = new Map(getLeafEntries(hi));

  const tsxFiles = [
    "frontend/src/components/layout/AppShell.tsx",
    "frontend/src/features/guide/NewUserGuidePrompt.tsx",
    "frontend/src/features/guide/GuidedTourModal.tsx",
    "frontend/src/routes/auth.tsx",
    "frontend/src/routes/app/settings.tsx",
    "frontend/src/routes/app/reports.tsx",
    "frontend/src/routes/app/dashboard.tsx",
    "frontend/src/features/backup/BackupRestorePanel.tsx",
    "frontend/src/features/trackers/TrackerManager.tsx",
  ];
  for (const rel of tsxFiles) {
    const src = readFileSync(path.resolve(rel), "utf8");
    const matches = src.matchAll(/\bt\(\s*"([A-Za-z0-9_.-]+)"/g);
    for (const m of matches) {
      const key = m[1];
      assert.ok(enMap.has(key), `Missing en key "${key}" referenced in ${rel}`);
      assert.ok(taMap.has(key), `Missing ta key "${key}" referenced in ${rel}`);
      assert.ok(hiMap.has(key), `Missing hi key "${key}" referenced in ${rel}`);
    }
  }

  const backupSrc = readFileSync(
    path.resolve("frontend/src/features/backup/BackupRestorePanel.tsx"),
    "utf8",
  );
  assert.match(backupSrc, /backupUi\.destinationTitle/);
  assert.match(backupSrc, /backupUi\.exportTitle/);
  assert.match(backupSrc, /backupUi\.restoreTitle/);

  const trackerSrc = readFileSync(
    path.resolve("frontend/src/features/trackers/TrackerManager.tsx"),
    "utf8",
  );
  assert.match(trackerSrc, /trackersUi\.title/);
  assert.match(trackerSrc, /trackersUi\.oadNotice/);

  const authSrc = readFileSync(path.resolve("frontend/src/routes/auth.tsx"), "utf8");
  assert.match(authSrc, /aria-invalid=/);
  assert.match(authSrc, /aria-describedby=/);
  assert.match(authSrc, /role="alert"/);
});
