import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@feltdb/feltkit/client";
import { FeltKitProvider } from "@feltdb/feltkit/react";
import { App } from "./App";
// The design foundation first (tokens, then components), then this product's own stylesheet.
import "@stack-ui/tokens/tokens.css";
import "@stack-ui/core/core.css";
import "./styles.css";

// Same origin as the page: the host serves the app, its functions, and AppPort together.
// AppBoundry 1.16 has no cookie sessions: there the operator-issued session is sent as a bearer token
// (kept in this origin's localStorage). FeltKit hosts keep the HttpOnly cookie session.
const client = createClient(__COLLAB_SPACE_HOST__ === "appboundry" ? { session: "bearer" } : {});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FeltKitProvider client={client}>
      <App />
    </FeltKitProvider>
  </StrictMode>,
);
