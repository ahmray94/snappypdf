import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  optimizeDeps: {
    include: ["pdfjs-dist"],
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("pdfjs-dist")) return "vendor-pdfjs";
          if (id.includes("pdf-lib")) return "vendor-pdflib";
          if (id.includes("node-forge")) return "vendor-forge";
          if (id.includes("xlsx")) return "vendor-xlsx";
          if (id.includes("mammoth") || id.includes("docx")) return "vendor-docx";
          if (id.includes("jszip")) return "vendor-jszip";
          if (id.includes("utif")) return "vendor-utif";
          if (id.includes("lucide-react")) return "vendor-icons";
        },
      },
    },
  },
});
