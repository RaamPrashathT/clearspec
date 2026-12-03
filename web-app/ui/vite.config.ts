import { execSync } from "node:child_process"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The production build (ui/dist) is what the Node server serves; the React source is not shipped.
// `npm run dev` here proxies API, file and WebSocket calls to `wrangler dev` (default port 8787).
const target = process.env.CLEARSPEC_SERVER ?? "http://127.0.0.1:8787" // wrangler dev

// The label in the bottom-right corner of the app: "v<RELEASE> · <commit> · <build time>". The commit and the time are
// stamped at every build, so each deploy shows something new. Bump RELEASE by hand for a real release.
const RELEASE = "1.5"
const git = (args: string) => { try { return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() } catch { return "" } }
const commit = process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) || git("rev-parse --short HEAD") || "local"
const dirty = !process.env.WORKERS_CI_COMMIT_SHA && git("status --porcelain --untracked-files=no") ? "+" : "" // deployed with uncommitted changes

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify({ release: RELEASE, commit: commit + dirty, built: new Date().toISOString() }),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900, // one local bundle; no network cost
  },
  server: {
    proxy: {
      "/api": target,
      "/files": target,
      "/ws": { target: target.replace(/^http/, "ws"), ws: true },
    },
  },
})
