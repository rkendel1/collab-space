# ADR 016: Packages are independent artifacts; a workspace holds a reference and an instance configuration

Status: accepted. Supersedes ADR 003 for new application instances; ADR 003's objects stay readable.

## Context
The canvas is a composition environment, not an application builder. A package must be:

- independently built and installed, with a stable identity and an explicit version;
- described by its manifest: capabilities, permissions, dependencies, a configuration contract, the data it
  owns, and upgrade semantics;
- distributed as a portable artifact.

A workspace may use a package, but must never become its owner. ADR 003's `app` object did not meet this:

- `appId` and `appVersion` were free strings, and nothing tied them to an artifact.
- The canvas object *was* the instance, so the instance had no identity apart from a projection.
- `manifest` was an unverified URL that nothing read.

## What already existed, and was reused
`feltkit build --target appboundry` produces an **`appboundry.app/1`** artifact, run by AppBoundry
(`@appport/appboundry`) and by FeltKit's artifact reference host. Its `manifest.json` already declares:

| Requirement | Field of appboundry.app/1 |
|---|---|
| Stable identity, explicit version | `application.id`, `application.version`; the SHA-256 of `manifest.json` is AppBoundry's `artifactId` |
| Capabilities | `functions[].capability` and the embedded AppPort manifest (`appport`) |
| Permissions | `permissions` (collections, services, `network`, `filesystem`) |
| Dependencies | `requires` (other applications' capabilities, by AppPort name and version range) |
| Data ownership | `collections` and `state.contract`: the package's state lives in its host |
| Lifecycle and upgrade | `state.contract` evolution and `state.migrations` (`appboundry.migrations/1`); a host refuses an upgrade its records do not satisfy |
| Portable distribution | the `.app` directory: `manifest.json`, `module.wasm` (imports nothing), digests of every file |

The one missing piece is a **declared instance configuration contract**. AppPort's `composeUi` composes
product UI declarations and states that it "never stores or mutates product state". That is the same rule,
for navigation rather than instances; it does not cover instances.

## Decision
- **Packages.** A package is an `appboundry.app/1` artifact. There is no new package format.
  `packages/checklist` is the example: a FeltKit application with its own `package.json`, its own lockfile
  and one dependency (`@feltdb/feltkit`, exact version). It imports nothing of Collab Space.
- **Instance configuration contract.** This is the argument schema of the package's
  `<id>.instance.create` capability, a declaration the format already carries. The contract is "what a host
  passes to create an instance". Only flat string, number, integer and boolean fields are accepted, and
  anything else is refused by name (`shared/packages.ts`). Proposed to FeltKit and AppBoundry as a declared
  manifest field (docs/PACKAGES.md); until then this is a convention, not a standard.
- **Three identities, never substituted:**

  | Identity | Form |
  |---|---|
  | Package | `id@version` plus `artifactSha256` |
  | Instance | `pi_…`, `urn:collab-space:instance:…` |
  | Workspace | `ws_…` |

  A canvas object (`ob_…`) is a fourth identity: a projection that only *shows* an instance, with content
  `{ instance: "pi_…" }`.
- **The workspace holds** (`packageInstances`):
  - the package reference read from the manifest: identity, digests, capabilities, requires, owned
    collections, permissions;
  - the configuration contract;
  - this instance's configuration, checked against the contract;
  - optionally a `binding`: the package host's AppPort endpoint and the instance id that host returned.
  It never holds the artifact, the module, the package's records or the host's credentials. Every read says
  so (`notHeld`).
- **Functions** (capabilities, so REST, AppPort and MCP all see them):
  - `package.introduce`: from the manifest's exact text; optionally shows the instance on a canvas.
  - `package.list` and `package.get`.
  - `package.configure`, `package.bind` and `package.remove`: each attributed in history and
    revision-checked; `remove` is refused while a canvas object shows the instance.
- **Determinism.** The same pure code (`shared/packages.ts`, `shared/sha256.ts`) reads the manifest in the
  browser and in the server. There is no model call and no network fetch.
- **Portability.** Export format `collab-space.workspace/3` adds `packageInstances` (reference and
  configuration only). Formats 1 and 2 still import.

## Consequences
- **Acceptance is demonstrated by `tests/e2e/package.e2e.mjs`:**
  1. The package is copied to an empty directory, installed from the registry with `npm ci`, and built there.
     The manifest is byte-identical to the committed fixture.
  2. The package's own tests pass against its artifact.
  3. It runs on its own host, the FeltKit reference host by default or the real AppBoundry runtime with
     `APPBOUNDRY_BIN`, and creates an instance from the configuration the workspace recorded.
  4. A production Collab Space server introduces it, shows it on a canvas and binds it.
  5. The export holds no package state or code.
  6. Removing the canvas object leaves the instance. Removing the instance leaves the package host's instance
     and records untouched.

  A browser test introduces the package through the canvas dialog.
- **The artifact digest depends on the dependency layout.** esbuild records module paths relative to the
  project, so a package is reproducible only from its own install (lockfile, `npm ci`). Measured: a build
  that borrowed Collab Space's `node_modules` produced a different `module.wasm` and manifest digest.
- **Not done:**
  - Collab Space does not run, proxy or call package hosts. Binding is a recorded reference that a person or
    agent supplies.
  - Nothing checks that a bound endpoint actually serves that artifact.
  - There is no upgrade flow for an instance from one package version to another in the workspace.
  - There is no registry or marketplace, which is a non-goal.
  - A canvas cannot create a package's source; introduction is from a built artifact.
