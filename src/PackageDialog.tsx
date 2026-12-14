/**
 * Introduce a package through the canvas (ADR 016). The person gives the package artifact's manifest.json; the
 * browser reads it with the same deterministic code the server checks it with (shared/packages.ts), shows what the
 * package is and declares, and asks for the instance configuration its contract requires. The server records a
 * reference and the configuration; the package itself is installed and run by its own host.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Alert, Button, Checkbox, Dialog, FieldGroup, Form, MetadataList, Select, TextField } from "@stack-ui/react";
import { droppedFile } from "./canvas/dialogs";
import { configProblem, readPackageManifest, type ConfigSchema } from "../shared/packages";

type Values = Record<string, string | boolean>;

function toConfig(schema: ConfigSchema, values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, p] of Object.entries(schema.properties)) {
    const v = values[name];
    if (p.type === "boolean") {
      if (typeof v === "boolean") out[name] = v;
    } else if (typeof v === "string" && v.trim() !== "") {
      out[name] = p.type === "number" || p.type === "integer" ? Number(v) : v;
    }
  }
  return out;
}

export function PackageDialog({ onClose, onIntroduce, busy, initial = "", header }: { onClose: () => void; onIntroduce: (manifest: string, config: Record<string, unknown>) => void; busy: boolean; initial?: string; header?: ReactNode }) {
  const [manifest, setManifest] = useState(initial);
  const [values, setValues] = useState<Values>({});
  const [tried, setTried] = useState(false);
  const read = useMemo(() => (manifest.trim() ? readPackageManifest(manifest) : null), [manifest]);
  const ok = read && !("problem" in read) ? read : null;
  const config = ok ? toConfig(ok.config, values) : {};
  const problem = ok ? configProblem(ok.config, config) : null;
  const set = (name: string, v: string | boolean) => setValues((x) => ({ ...x, [name]: v }));

  const submit = () => {
    setTried(true);
    if (ok && !problem) onIntroduce(manifest, config);
  };

  return (
    <Dialog id="add-app" open title="Add a package" description="Paste, or drop here, the manifest.json of a package artifact. It is build output: run feltkit build --target appboundry in the package project and take <name>.app/manifest.json. This workspace keeps a reference to that exact artifact and this instance's configuration; the package and its data stay with the package." onClose={onClose}>
      {header}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void droppedFile(e)?.text().then(setManifest);
        }}
      >
      <Form label="Add a package" submitLabel="Add to canvas" busy={busy} onSubmit={submit} actions={<Button variant="ghost" label="Cancel" onClick={onClose} />}>
        <TextField id="package-manifest" label="Package manifest (manifest.json)" multiline rows={5} value={manifest} onChange={setManifest} required />
        {read && "problem" in read && <Alert tone="critical" title="Not a package artifact">{read.problem}</Alert>}
        {ok && (
          <>
            <MetadataList
              attrs={{ "data-testid": "package-identity" }}
              items={[
                { label: "Package", value: `${ok.package.id}@${ok.package.version}` },
                { label: "Artifact (SHA-256 of manifest)", value: <code title={ok.package.artifactSha256}>{ok.package.artifactSha256.slice(0, 16)}…</code> },
                { label: "Publishes", value: ok.package.capabilities.join(", ") || "nothing" },
                { label: "Owns its state", value: ok.package.owns.join(", ") || "none" },
                { label: "Host access", value: `network ${ok.package.permissions.network}, filesystem ${ok.package.permissions.filesystem}` },
                ...(ok.package.requires.length ? [{ label: "Requires", value: ok.package.requires.join(", ") }] : []),
              ]}
            />
            <FieldGroup id="package-config" legend="Instance configuration" hint={ok.package.instanceCapability ? `The contract the package declares (${ok.package.instanceCapability}).` : "This package declares no instance configuration."}>
              {Object.entries(ok.config.properties).map(([name, p]) => {
                const id = `package-config-${name}`;
                const required = ok.config.required.includes(name);
                const hint = typeof p.description === "string" ? p.description : undefined;
                if (p.type === "boolean") return <Checkbox key={name} id={id} label={name} checked={values[name] === true} onChange={(v) => set(name, v)} />;
                if (Array.isArray(p.enum)) return <Select key={name} id={id} label={name} required={required} value={String(values[name] ?? "")} onChange={(v) => set(name, v)} options={[{ value: "", label: "Choose…" }, ...p.enum.map((v) => ({ value: String(v), label: String(v) }))]} />;
                const numeric = p.type === "number" || p.type === "integer";
                return <TextField key={name} id={id} label={name} hint={hint} required={required} type={numeric ? "number" : "text"} min={numeric && typeof p.minimum === "number" ? p.minimum : undefined} max={numeric && typeof p.maximum === "number" ? p.maximum : undefined} maxlength={typeof p.maxLength === "number" ? p.maxLength : undefined} value={String(values[name] ?? "")} onChange={(v) => set(name, v)} />;
              })}
            </FieldGroup>
            {tried && problem && <Alert tone="attention" title="Configuration">{problem}</Alert>}
          </>
        )}
      </Form>
      </div>
    </Dialog>
  );
}
