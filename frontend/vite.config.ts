import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const frontendRoot = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": frontendRoot + "src",
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    hmr: {
      host: "localhost",
      port: 3000,
    },
    middlewareMode: false,
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("firebase") || id.includes("@firebase")) return "vendor-firebase";
          if (id.includes("three") || id.includes("@react-three")) return "vendor-3d";
          if (id.includes("recharts") || id.includes("d3-")) return "vendor-charts";
          if (id.includes("pdfjs-dist") || id.includes("tesseract.js")) return "vendor-ocr";
          if (id.includes("@radix-ui") || id.includes("lucide-react") || id.includes("cmdk")) {
            return "vendor-ui";
          }
          if (
            id.includes("react-dom") ||
            id.includes("node_modules/react/") ||
            id.includes("node_modules\\react\\") ||
            id.includes("@tanstack")
          ) {
            return "vendor-react";
          }
          return undefined;
        },
      },
    },
  },
});
