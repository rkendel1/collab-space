import { useState, type FormEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { parseWorkspacePath } from "../shared/model";
import { navigate } from "./util";

export function Home({ onError }: { onError: (e: unknown) => void }) {
  const mine = useQueryState(api.workspaces.mine, {});
  const create = useMutation(api.workspaces.create);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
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

  const open = (e: FormEvent) => {
    e.preventDefault();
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
    <main className="home">
      <section className="home-main">
        <h1>Workspaces</h1>
        {mine.error ? (
          <p className="error-text">{mine.error.message}</p>
        ) : !mine.data ? (
          <p className="muted">Loading…</p>
        ) : mine.data.length === 0 ? (
          <p className="muted">No workspaces yet. Create one to start.</p>
        ) : (
          <ul className="ws-list" data-testid="workspace-list">
            {mine.data.map((w) => (
              <li key={w.rid}>
                <a href={w.paths.canonical} onClick={(e) => (e.preventDefault(), navigate(w.paths.canonical))}>
                  <span className="ws-name">{w.name}</span>
                  <span className="ws-meta">
                    {w.visibility === "public" ? "Public" : "Private"} · {w.access.level === "admin" ? "Owner" : w.access.level === "write" ? "Editor" : "Viewer"} · {w.paths.canonical}
                  </span>
                  {w.description && <span className="ws-desc">{w.description}</span>}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      <aside className="home-side">
        <form className="card stack" onSubmit={submit} aria-label="New workspace">
          <h2>New workspace</h2>
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Q1 launch" required />
          </label>
          <label className="field">
            <span>Description</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="Optional" />
          </label>
          <label className="field">
            <span>Visibility</span>
            <select value={visibility} onChange={(e) => setVisibility(e.target.value as "private" | "public")}>
              <option value="private">Private — only people and agents you grant</option>
              <option value="public">Public — anyone can read; only grantees edit</option>
            </select>
          </label>
          <button type="submit" disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create workspace"}
          </button>
        </form>
        <form className="card stack" onSubmit={open} aria-label="Open a workspace">
          <h2>Open by address</h2>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://…/w/launch-plan" />
          <button className="secondary" type="submit">
            Open
          </button>
        </form>
      </aside>
    </main>
  );
}
