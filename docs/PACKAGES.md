# Packages in Collab Space

The canvas composes packages; it does not build or own them (ADR 016). A **package** is an application built
and installed on its own: an `appboundry.app/1` artifact. A **workspace** records that it uses one: a reference
to the exact artifact, and the configuration of an **instance**. A **canvas object** may show that instance.

```
package  checklist@1.0.0, artifact sha256 f7b001d5…   built and installed independently; owns its state
   ▲ referenced by
instance pi_…  (workspace record: package reference + configuration [+ binding to the package's host])
   ▲ shown by
canvas object ob_…  { instance: "pi_…" }                a projection; removing it leaves the instance
```

## Building a package (example: `packages/checklist`)

```bash
cd packages/checklist
npm ci
npm run build:artifact   # feltkit build --target appboundry → checklist.app/
npm test                 # its own tests, against its artifact, in FeltKit's artifact host
```

The package imports nothing of Collab Space and declares one dependency, `@feltdb/feltkit`, pinned exactly.
Its artifact runs on AppBoundry without Collab Space:

```bash
npx @appport/appboundry@1.16.0 run checklist.app --state <dir>
```

This was verified with 1.16.0: `artifact verify` passes, and an instance was created and used through
`/api/mutation/...` and through AppPort.

**Reproducibility.** Build from the package's own install. The bundle records module paths relative to the
project, so the same sources built against another `node_modules` layout give a different digest. Measured,
not assumed: `tests/e2e/package.e2e.mjs` rebuilds in an empty directory with `npm ci` and compares the result
byte for byte with `tests/fixtures/checklist-1.0.0.manifest.json`.

## What a package declares, and where Collab Space reads it

| Requirement | Read from `manifest.json` |
|---|---|
| Identity and version | `application.id`, `application.version`, plus the SHA-256 of the manifest's exact text (AppBoundry's artifact id) |
| Capabilities | `functions[].capability` (`name@version`) |
| Permissions | `permissions.network`, `.filesystem`, `.services` |
| Dependencies | `requires` |
| Data ownership | `collections`: listed, never copied |
| Configuration contract | the argument schema of `<id>.instance.create` (a convention, see Gaps) |
| Upgrade semantics | `state.contract` and `state.migrations`, applied by the package's host, not by the workspace |

## Using a package in a workspace

- **On the canvas.**
  1. Click **App** and paste the artifact's `manifest.json`.
  2. The dialog shows the package's identity, digest, capabilities, owned state and host access, and turns
     its configuration contract into fields.
  3. Click **Add to canvas**.

  Anything that is not `appboundry.app/1` is refused by name.
- **As capabilities** (REST `/api/...`, AppPort, MCP):

  | Capability | What it does |
  |---|---|
  | `package.introduce` `{ ref, manifest, config?, title?, canvas?, x?, y? }` | `manifest` is the file's exact text |
  | `package.list` `{ ref }` and `package.get` `{ ref, rid }` | Each item carries `shownOn` (canvas objects) and `notHeld` |
  | `package.configure` `{ ref, rid, revision, config, title? }` | Checked against the contract; a stale revision is refused |
  | `package.bind` `{ ref, rid, revision, endpoint, instanceRef }` | Records the package host's AppPort endpoint (http(s), no credentials) and the instance id it returned |
  | `package.remove` `{ ref, rid }` | Refused while a canvas object shows the instance. The package and its host's state are not touched |

- **Export** (`collab-space.workspace/3`) carries each instance's reference and configuration; never the
  artifact or the package's records.

## Evidence

| What | How |
|---|---|
| Domain, authorization, export | `tests/packages.test.ts`, 7 tests, part of `npm test` |
| Package on its own host | `packages/checklist/test/artifact.test.mjs` |
| Built in isolation, introduced, bound, removed | `tests/e2e/package.e2e.mjs`, part of `npm run test:e2e`; evidence in `docs/evidence/packages/composition.json` (reference host) and `composition-appboundry.json` (AppBoundry 1.16.0, with `APPBOUNDRY_BIN`) |
| Introduced through the canvas | `tests/e2e/browser.e2e.mjs`; screenshots 19 and 20 in `docs/evidence/screenshots` |

## checklist 1.1.0: a package that consumes decisions (Slice 4)

1.1.0 adds two entries to the manifest's `requires`:
- `decision.get` 1: read the decision an item rests on;
- `decision.consumer.record` 1: tell its provider which item depends on it.

The package names no Collab Space type: whatever the operator binds provides those capabilities. An item may
carry a `basis` (provider, decision, revision, status, standing, when read, whether reported):
- `addItem` refuses a basis that is not an accepted decision;
- `checkBasis` re-reads and updates only the basis, so the item stays the package's own.

The package uses `ctx.capabilities` through AppBoundry's `capabilities@1`; it still has no network of its own.
The fixture is `tests/fixtures/checklist-1.1.0.manifest.json`. Slice 3 instances that reference 1.0.0 stay on
1.0.0: there is no instance upgrade.

## Gaps (honest)

- **Configuration contract.** `appboundry.app/1` has no field for it. Collab Space reads the arguments of
  `<id>.instance.create`, so a package without that capability declares no configuration. Proposal for
  FeltKit and AppBoundry: a declared `instance.config` schema in the manifest. Collab Space would read it in
  place of the convention.
- **Binding is a recorded reference.** Collab Space does not call, proxy or authenticate to package hosts. It
  does not check that the endpoint serves the referenced artifact, and it holds no host credentials.
- **No version upgrade** of an instance inside the workspace. Introducing a newer artifact creates a new
  instance. The package's own data upgrades are its host's job (state contract and migrations).
- **Pasting the manifest.** There is no file picker: stack-ui has no file field yet, and stack-ui's rule is two
  product uses before a component. Image uploads in Collab Space would be the second.
- **Legacy objects.** ADR 003 `app` objects (`appId`, …) still load and show as "unverified application
  description"; nothing converts them.
