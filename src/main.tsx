import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@feltdb/feltkit/client";
import { FeltKitProvider } from "@feltdb/feltkit/react";
import { App } from "./App";
// The design foundation first (tokens, then components), then this product's own stylesheet.
import "@stack-ui/tokens/tokens.css";
import "@stack-ui/core/core.css";
import "./styles.css";

// Same origin as the page: the host serves the app, its functions, and AppPort together. The session is an
// HttpOnly cookie on both hosts (FeltKit, and AppBoundry's web@1 since Slice 6): no credential in page storage.
const client = createClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FeltKitProvider client={client}>
      <App />
    </FeltKitProvider>
  </StrictMode>,
);
