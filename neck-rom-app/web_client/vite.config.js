import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = import.meta.dirname;
const output = resolve(root, "../static/dist");

export default defineConfig({
  base: "/static/dist/",
  configFile: false,
  publicDir: false,
  worker: { format: "iife" },
  build: {
    outDir: output,
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(root, "main.js"),
      output: {
        entryFileNames: "app.js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "[name][extname]",
      },
    },
  },
  plugins: [{
    name: "copy-mediapipe-wasm",
    closeBundle() {
      const source = resolve(root, "node_modules/@mediapipe/tasks-vision/wasm");
      const destination = resolve(output, "wasm");
      mkdirSync(destination, { recursive: true });
      for (const file of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
        copyFileSync(resolve(source, file), resolve(destination, file));
      }
    },
  }],
});
