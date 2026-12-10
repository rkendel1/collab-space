import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Which host serves this frontend. Set only by `scripts/build-artifact.mjs` (COLLAB_SPACE_HOST=appboundry):
 * AppBoundry 1.16 accepts sessions as `Authorization: Bearer` only (no HttpOnly cookie sessions), so the page
 * must hold the operator-issued session itself. On FeltKit hosts the default cookie session is kept.
 */
const host = process.env.COLLAB_SPACE_HOST === "appboundry" ? "appboundry" : "feltkit";

export default defineConfig({
  plugins: [react()],
  define: { __COLLAB_SPACE_HOST__: JSON.stringify(host) },
});
