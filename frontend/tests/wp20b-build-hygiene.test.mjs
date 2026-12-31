import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

test("WP-20B: vite.config.ts defines deterministic vendor manualChunks without inflating chunkSizeWarningLimit", () => {
  const viteConfig = fs.readFileSync(path.join(repoRoot, "frontend/vite.config.ts"), "utf8");
  assert.match(viteConfig, /manualChunks\s*\(/);
  for (const chunkName of [
    "vendor-firebase",
    "vendor-3d",
    "vendor-charts",
    "vendor-ocr",
    "vendor-ui",
    "vendor-react",
  ]) {
    assert.ok(viteConfig.includes(`"${chunkName}"`), `Missing manualChunk ${chunkName}`);
  }
  assert.doesNotMatch(viteConfig, /chunkSizeWarningLimit/);
});

test("WP-20B: dashboard.tsx lazy-loads AnatomicalScene inside Suspense", () => {
  const dashboard = fs.readFileSync(
    path.join(repoRoot, "frontend/src/routes/app/dashboard.tsx"),
    "utf8",
  );
  assert.match(dashboard, /const AnatomicalScene = lazy\(/);
  assert.match(dashboard, /<Suspense\b/);
  assert.doesNotMatch(
    dashboard,
    /^import\s+\{\s*AnatomicalScene\s*\}\s+from\s+["']@\/features\/anatomy/m,
  );
});

test("WP-20B: eslint.config.js preserves react-hooks and typescript-eslint without blanket rule suppression", () => {
  const eslintConfig = fs.readFileSync(path.join(repoRoot, "frontend/eslint.config.js"), "utf8");
  assert.match(eslintConfig, /tseslint\.configs\.recommended/);
  assert.match(eslintConfig, /reactHooks\.configs\.recommended\.rules/);
  assert.match(eslintConfig, /eslintPluginPrettier/);
});
