# Migration: Slice 8 (credential boundary)

Collab Space itself needs no change: no Collab Space code reads or forwards a credential. The changes are in the
runtimes it is hosted on.

## FeltKit (Slice 8 branch on 0.6.3)

| Who | Before | Now | Action |
| --- | --- | --- | --- |
| An application with an external AuthBoundry authority in development (`authority: { url: "http://127.0.0.1:…" }`) | accepted | refused with `CONFIGURATION` | Add `insecureLoopback: true` (only valid for `http:` to a loopback IP literal) |
| `authBoundryFromEnvironment()` (`FELTKIT_AUTHBOUNDRY_URL`) | any scheme | `https:`; `http:` to a loopback literal only with `FELTKIT_AUTHBOUNDRY_INSECURE_LOOPBACK=1` | Use `https:` or set the opt-in in development |
| Any AuthBoundry authority | redirects followed | refused (`REDIRECT_REFUSED`, decision `unavailable`) | Point at the authority's API origin itself |
| `feltkit operator signin` (CLI) | received the bearer through the Studio response | asks for `session: "bearer"` | Upgrade the CLI with the server |
| Studio in a browser | the cookie was the operator bearer | the cookie is an `fkb_` browser session (8 h, or the parent's expiry); sign-out ends only it | Sign in again once after the upgrade |
| Scripts that read the Studio cookie and used it as a bearer | worked | 401 | Use `feltkit operator signin` for a bearer |
| Services console (`startManagementConsole`) | the cookie was an `fks_` session | `fkb_` browser session | none |

## AppBoundry (Slice 8 branch)

See AppBoundry `docs/migration-slice-8.md`:
- `authority.json` needs `"insecureLoopback": true` for a development `http:` authority;
- the CLI/MCP host needs `APPPORT_AUTHBOUNDRY_INSECURE_LOOPBACK=1` for a development `http:` authority;
- `appboundry admin --url` needs `https:`, except for a loopback literal;
- redirects are refused everywhere.

## Collab Space e2e

The harness configures no external AuthBoundry authority (no `authority.json`, `APPPORT_AUTHBOUNDRY_*` or
`FELTKIT_AUTHBOUNDRY_*`), and it does not sign in operators. No harness change is needed. The two e2e runs in
`docs/EVIDENCE.md` confirm this.
