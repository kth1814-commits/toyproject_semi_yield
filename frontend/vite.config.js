import { defineConfig } from "vite";

export default defineConfig({
  root: process.cwd(),
  envDir: "..",
  server: {
    port: 5173,
    strictPort: false,
    fs: {
      allow: [process.cwd()],
    },
  },
});
