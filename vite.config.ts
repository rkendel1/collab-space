import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The same frontend on both hosts: the session is an HttpOnly cookie on FeltKit and on AppBoundry (web@1).
export default defineConfig({
  plugins: [react()],
});
