import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The Python app serves index.html at / and everything beside it at /web/.
export default defineConfig({
  base: "/web/",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // emptyOutDir stays off: city.js and vendor/ live in the same folder
  build: { outDir: "../dispatch/web", emptyOutDir: false },
});
