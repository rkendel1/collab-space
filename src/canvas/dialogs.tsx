/** Asking for what a new item, or a link, needs. */
import { useState, type DragEvent } from "react";
import { Button, Dialog, Form, Select, Tabs, TextField } from "@stack-ui/react";
import { PackageDialog } from "../PackageDialog";

export function AddDialog({ type, onClose, onAdd }: { type: "link" | "image"; onClose: () => void; onAdd: (content: Record<string, unknown>) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [title, first, second] = type === "link" ? ["Add a link", "URL (https://…)", "Title (optional)"] : ["Add an image reference", "Image URL (https://…)", "Description (alt text)"];
  const submit = () => {
    if (!a.trim()) return;
    onAdd(type === "link" ? { url: a.trim(), title: b.trim() } : { src: a.trim(), alt: b.trim() });
  };
  return (
    <Dialog id={`add-${type}`} open title={title} onClose={onClose}>
      <Form label={title} submitLabel="Add" onSubmit={submit} actions={<Button variant="ghost" label="Cancel" onClick={onClose} />}>
        <TextField id={`add-${type}-first`} label={first} value={a} onChange={setA} required />
        <TextField id={`add-${type}-second`} label={second} value={b} onChange={setB} />
      </Form>
    </Dialog>
  );
}

/**
 * Adding an application. By address needs nothing but the app's URL. A package artifact keeps the exact
 * reference and configuration (ADR 016); its manifest.json is build output, so it is not in a source tree.
 */
export function AppDialog({ manifest, busy, onClose, onEmbed, onIntroduce }: { manifest?: string; busy: boolean; onClose: () => void; onEmbed: (content: Record<string, unknown>) => void; onIntroduce: (manifest: string, config: Record<string, unknown>) => void }) {
  const [mode, setMode] = useState(manifest ? "package" : "address");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const tabs = <Tabs label="How to add the application" idPrefix="add-app-mode" active={mode} onSelect={setMode} tabs={[{ id: "address", label: "By address" }, { id: "package", label: "Package manifest" }]} />;
  if (mode === "package") return <PackageDialog busy={busy} initial={manifest} header={tabs} onClose={onClose} onIntroduce={onIntroduce} />;
  const submit = () => {
    const value = url.trim();
    if (value) onEmbed({ url: /^https?:\/\//i.test(value) ? value : `${/^(localhost|127\.0\.0\.1)\b/.test(value) ? "http" : "https"}://${value}`, title: title.trim() });
  };
  return (
    <Dialog id="add-app" open title="Add an application" description="Put a running web app on the canvas. No manifest or build is needed: give its address. A site that refuses to be embedded still opens from the Open link." onClose={onClose}>
      {tabs}
      <Form label="Add an application" submitLabel="Add to canvas" onSubmit={submit} actions={<Button variant="ghost" label="Cancel" onClick={onClose} />}>
        <TextField id="embed-url" label="Application address (https://… or localhost:3000)" value={url} onChange={setUrl} required />
        <TextField id="embed-name" label="Name (optional)" value={title} onChange={setTitle} />
      </Form>
    </Dialog>
  );
}

/** Reads a manifest.json dropped onto the canvas or a dialog. */
export function droppedFile(e: DragEvent): File | null {
  const file = e.dataTransfer.files[0];
  return file && /\.json$/i.test(file.name) && file.size <= 512_000 ? file : null;
}

export function LinkDialog({ current, targets, onClose, onSave }: { current: string; targets: { value: string; label: string }[]; onClose: () => void; onSave: (link: string) => void }) {
  const [url, setUrl] = useState(current);
  return (
    <Dialog id="item-link" open title="Link this item" description="Link to a web page, or to another item or canvas of this workspace." onClose={onClose}>
      <Form label="Link this item" submitLabel="Save link" onSubmit={() => onSave(url.trim())} actions={<>{current && <Button variant="danger" label="Remove link" onClick={() => onSave("")} />}<Button variant="ghost" label="Cancel" onClick={onClose} /></>}>
        <Select id="item-link-target" label="In this workspace" value={targets.some((t) => t.value === url) ? url : ""} options={[{ value: "", label: "Choose…" }, ...targets]} onChange={(v) => v && setUrl(v)} />
        <TextField id="item-link-url" label="Address" value={url} onChange={setUrl} />
      </Form>
    </Dialog>
  );
}
