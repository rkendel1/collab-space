import { useState } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { EmptyState, ErrorPanel, Form, Loading, PageHeader, Select, StatusIndicator, TextField } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { parseWorkspacePath } from "../shared/model";
import { navigate } from "./util";

const LEVEL_LABEL = { admin: "Owner", write: "Editor", read: "Viewer" } as const;

export function Home({ onError }: { onError: (e: unknown) => void }) {
  const mine = useQueryState(api.workspaces.mine, {});
  const create = useMutation(api.workspaces.create);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");

  const submit = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const ws = await create({ name: name.trim(), description: description.trim() || undefined, visibility });
      navigate(ws.paths.canonical);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const open = () => {
    const raw = address.trim();
    if (!raw) return;
    let path = raw;
    try {
      path = new URL(raw).pathname;
    } catch {
      path = raw.startsWith("/w/") ? raw : `/w/${raw}`;
    }
    if (parseWorkspacePath(path)) navigate(path);
    else onError(new Error("That is not a workspace address (…/w/<workspace>)."));
  };

  return (
    <div className="collab-space-home">
      <section className="collab-space-home__list" aria-label="Your workspaces">
        <PageHeader title="Workspaces" description="Workspaces you own or have been granted." />
        {mine.error ? (
          <ErrorPanel title="Workspaces could not be loaded" message={mine.error.message} />
        ) : !mine.data ? (
          <Loading what="workspaces" />
        ) : mine.data.length === 0 ? (
          <EmptyState title="No workspaces yet" body="Create one to start." />
        ) : (
          <ul className="collab-space-workspaces" data-testid="workspace-list">
            {mine.data.map((w) => (
              <li key={w.rid}>
                <a href={w.paths.canonical} onClick={(e) => (e.preventDefault(), navigate(w.paths.canonical))}>
                  <strong>{w.name}</strong>
                </a>
                <span className="collab-space-meta">
                  <StatusIndicator label={w.visibility === "public" ? "Public" : "Private"} /> {LEVEL_LABEL[w.access.level as keyof typeof LEVEL_LABEL] ?? w.access.level} · {w.paths.canonical}
                </span>
                {w.description && <span className="collab-space-muted">{w.description}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="collab-space-home__side" aria-label="Create or open">
        <Form label="New workspace" submitLabel="Create workspace" busy={busy} onSubmit={() => void submit()}>
          <h2>New workspace</h2>
          <TextField id="ws-name" label="Name" value={name} onChange={setName} maxlength={120} placeholder="Q1 launch" required />
          <TextField id="ws-description" label="Description" value={description} onChange={setDescription} maxlength={2000} hint="Optional" />
          <Select
            id="ws-visibility"
            label="Visibility"
            value={visibility}
            onChange={(v) => setVisibility(v as "private" | "public")}
            options={[
              { value: "private", label: "Private — only people and agents you grant" },
              { value: "public", label: "Public — anyone can read; only grantees edit" },
            ]}
          />
        </Form>
        <Form label="Open a workspace" submitLabel="Open" submitVariant="secondary" onSubmit={open}>
          <h2>Open by address</h2>
          <TextField id="ws-address" label="Address" value={address} onChange={setAddress} placeholder="https://…/w/launch-plan" />
        </Form>
      </section>
    </div>
  );
}
