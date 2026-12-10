# ADR 004: Agents discover workspaces without registering

Status: accepted (Slice 1)

## Context
An agent that was not present when a workspace was created must be able to find out what it is and how to
work with it, given only a URL.

## Decision
- `GET {origin}/.well-known/collab-space` (protocol `collab-space.discovery/1`) describes the deployment:
  URL patterns, identity scheme, authentication schemes, the access-request endpoint, and the interfaces (REST
  `/v1`, function API, AppPort, MCP).
- `GET {origin}/w/{ref}` with `Accept: application/json` (or `.json`, `?format=json`) returns a workspace
  descriptor: identity, status `ok | access_required | not_found`, the caller's access level and the
  operations available to it. HTML responses carry `Link: rel="describedby"` and `rel="alternate"` headers.
- No registry, API key exchange or prior contact is needed to *discover*. Authentication is needed to
  *act*, and a URL is never a credential.
- The same functions serve the UI, REST, AppPort and MCP. Discovery is FeltKit's AppPort manifest plus this
  app's well-known document, not a second capability registry.

## Consequences
- Proven end to end by `tests/e2e/http.e2e.mjs` "an independent agent discovers…".
- An agent still needs an identity on the deployment (a session issued by the operator, or an API key).
  Federated agent identity is out of scope for Slice 1.
