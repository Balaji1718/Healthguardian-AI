import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ts = require("../frontend/node_modules/typescript");
const source = fs.readFileSync(new URL("../frontend/src/core/glucose.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
export const { glucoseMgDl } = new Function("exports", js + "; return exports;")({});
