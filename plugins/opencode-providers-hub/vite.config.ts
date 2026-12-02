import { defineConfig } from "vite"
import { gui } from "@opencode/plugin/gui/vite"

// Builds src/gui.tsx into dist/gui-experimental.cjs, the file the
// "./gui-experimental" export points to.
//
// The vendored Jet Hub client renders with React, so React is bundled into the
// output. React reads `process.env.NODE_ENV` at module scope; the desktop window
// has no `process`, so both are replaced at build time.
export default defineConfig({
  plugins: [gui()],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env": "{}",
    "process.platform": JSON.stringify("browser"),
  },
})
