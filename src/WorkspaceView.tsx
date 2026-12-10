import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { atLeast, paths, type AccessLevel } from "../shared/model";
import { Canvas } from "./Canvas";
import { absolute, errorCode, navigate } from "./util";

interface Props {
  route: { ref: string; canvas?: string; object?: string };
  signedIn: boolean;
  principalId: string | null;
  onError: (e: unknown) => void;
  onInfo: (text: string) => void;
}

export function WorkspaceView({ route, signedIn, principalId, onError, onInfo }: Props) {
  const ws = useQueryState(api.workspaces.get, { ref: route.ref });
  const canvases = useQueryState(api.canvases.list, ws.data ? { ref: ws.data.rid } : "skip");
  const [shareOpen, setShareOpen] = useState(false);
  const createCanvas = useMutation(api.canvases.create);
  const updateCanvas = useMutation(api.canvases.update);
  const removeCanvas = useMutation(api.canvases.remove);
  const updateWs = useMutation(api.workspaces.update);

  if (ws.error) return <AccessScreen code={errorCode(ws.error)} message={ws.error.message} refName={route.ref} signedIn={signedIn} onError={onError} />;
  if (!ws.data || !canvases.data) return <div className="center muted">Opening workspace…</div>;

  const w = ws.data;
  const level = w.access.level as AccessLevel;
  const canWrite = atLeast(level, "write");
  const ref = w.slug ?? w.rid;
  const list = canvases.data.items;
  const current = list.find((c) => c.rid === route.canvas) ?? list.find((c) => c.rid === w.config.defaultCanvas) ?? list[0]!;

  const addCanvas = async () => {
    const name = window.prompt("Canvas name", `Canvas ${list.length + 1}`);
    if (!name?.trim()) return;
    try {
      const c = await createCanvas({ ref: w.rid, name: name.trim() });
      navigate(paths.canvas(ref, c.rid));
    } catch (e) {
      onError(e);
    }
  };

  return (
    <div className="ws">
      <div className="ws-bar">
        <div className="ws-title">
          <WorkspaceName name={w.name} editable={canWrite} onRename={(name) => updateWs({ ref: w.rid, name }).catch(onError)} />
          <span className={`badge ${w.visibility}`}>{w.visibility === "public" ? "Public" : "Private"}</span>
          <span className="badge level" data-testid="access-level">
            {level === "admin" ? "Owner" : level === "write" ? "Can edit" : "Read only"}
          </span>
        </div>
        <nav className="tabs" aria-label="Canvases">
          {list.map((c) => (
            <button
              key={c.rid}
              className={`tab ${c.rid === current.rid ? "on" : ""}`}
              onClick={() => navigate(paths.canvas(ref, c.rid))}
              onDoubleClick={async () => {
                if (!canWrite) return;
                const name = window.prompt("Rename canvas", c.name);
                if (name?.trim() && name !== c.name) await updateCanvas({ rid: c.rid, name: name.trim() }).catch(onError);
              }}
              title={canWrite ? "Double-click to rename" : c.name}
            >
              {c.name}
              {canWrite && list.length > 1 && c.rid === current.rid && (
                <span
                  className="tab-x"
                  role="button"
                  aria-label={`Delete canvas ${c.name}`}
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!window.confirm(`Delete "${c.name}" and everything on it?`)) return;
                    await removeCanvas({ rid: c.rid }).catch(onError);
                    navigate(paths.workspace(ref));
                  }}
                >
                  ×
                </span>
              )}
            </button>
          ))}
          {canWrite && (
            <button className="tab add" onClick={addCanvas} aria-label="New canvas">
              +
            </button>
          )}
        </nav>
        <button className="secondary" onClick={() => setShareOpen((v) => !v)} aria-expanded={shareOpen}>
          Share
        </button>
      </div>
      <div className="ws-body">
        <Canvas key={current.rid} workspace={w} canvas={current} canWrite={canWrite} focusObject={route.object} onError={onError} />
        {shareOpen && <SharePanel workspace={w} level={level} principalId={principalId} onClose={() => setShareOpen(false)} onError={onError} onInfo={onInfo} />}
      </div>
    </div>
  );
}

function WorkspaceName({ name, editable, onRename }: { name: string; editable: boolean; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  if (!editing) {
    return (
      <h1 className="ws-name" onDoubleClick={() => editable && setEditing(true)} title={editable ? "Double-click to rename" : undefined} data-testid="workspace-name">
        {name}
      </h1>
    );
  }
  const done = () => {
    setEditing(false);
    if (value.trim() && value.trim() !== name) onRename(value.trim());
  };
  return <input className="ws-name-input" autoFocus value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />;
}

function AccessScreen({ code, message, refName, signedIn, onError }: { code?: string; message: string; refName: string; signedIn: boolean; onError: (e: unknown) => void }) {
  const request = useMutation(api.sharing.requestAccess);
  const [sent, setSent] = useState<string | null>(null);
  const [note, setNote] = useState("");
  if (code === "NOT_FOUND") {
    return (
      <div className="center">
        <div className="card narrow">
          <h1>No such workspace</h1>
          <p className="muted">Nothing here is addressed by “{refName}”.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="center">
      <div className="card narrow stack" data-testid="access-screen">
        <h1>{signedIn ? "You don’t have access yet" : "This workspace is private"}</h1>
        <p className="muted">{message}</p>
        {signedIn ? (
          sent ? (
            <p data-testid="request-status">Request sent ({sent}). The owner will see it in the workspace’s Share panel.</p>
          ) : (
            <form
              className="stack"
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                try {
                  const r = await request({ ref: refName, role: "editor", message: note });
                  setSent(r.status);
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for the owner (optional)" maxLength={1000} />
              <button type="submit">Request access</button>
            </form>
          )
        ) : (
          <p>Sign in (top right), then request access. Knowing the address alone gives no access.</p>
        )}
      </div>
    </div>
  );
}

function SharePanel({ workspace: w, level, principalId, onClose, onError, onInfo }: { workspace: any; level: AccessLevel; principalId: string | null; onClose: () => void; onError: (e: unknown) => void; onInfo: (t: string) => void }) {
  const isAdmin = level === "admin";
  const sharing = useQueryState(api.sharing.list, isAdmin ? { ref: w.rid } : "skip");
  const updateWs = useMutation(api.workspaces.update);
  const grant = useMutation(api.sharing.grant);
  const revoke = useMutation(api.sharing.revoke);
  const decide = useMutation(api.sharing.decide);
  const [who, setWho] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("editor");
  const [slug, setSlug] = useState<string>(w.slug ?? "");

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onInfo("Copied.");
    } catch {
      onInfo(text);
    }
  };
  const addresses = [
    { label: "Workspace URL", value: absolute(w.paths.canonical), testid: "canonical-url" },
    { label: "Permanent link (survives slug changes)", value: absolute(w.paths.permalink), testid: "permalink" },
    { label: "For agents (JSON description)", value: absolute(`${w.paths.permalink}.json`), testid: "agent-url" },
    { label: "Identity (independent of any host)", value: w.id, testid: "urn" },
  ];

  return (
    <aside className="share" aria-label="Share">
      <div className="share-head">
        <h2>Share</h2>
        <button className="ghost" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <section className="stack">
        {addresses.map((a) => (
          <label key={a.label} className="field">
            <span>{a.label}</span>
            <div className="copy-row">
              <input readOnly value={a.value} data-testid={a.testid} onFocus={(e) => e.target.select()} />
              <button className="secondary" onClick={() => copy(a.value)}>
                Copy
              </button>
            </div>
          </label>
        ))}
        <p className="hint">An address identifies the workspace; it never grants access. {principalId ? `You are ${principalId}.` : "You are not signed in."}</p>
      </section>
      {isAdmin && (
        <>
          <section className="stack">
            <h3>Visibility</h3>
            <label className="toggle">
              <input type="checkbox" checked={w.visibility === "public"} onChange={(e) => updateWs({ ref: w.rid, visibility: e.target.checked ? "public" : "private" }).catch(onError)} data-testid="public-toggle" />
              <span>Anyone with the address can read (public, read-only)</span>
            </label>
            <form
              className="copy-row"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const next = await updateWs({ ref: w.rid, slug: slug.trim() || null });
                  navigate(next.paths.canonical, true);
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="slug" aria-label="Slug" />
              <button className="secondary" type="submit">
                Set slug
              </button>
            </form>
          </section>
          <section className="stack">
            <h3>People and agents</h3>
            <form
              className="grant-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!who.trim()) return;
                try {
                  await grant({ ref: w.rid, principalId: who.trim(), role });
                  setWho("");
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="principal id (e.g. lin, agent:scout)" aria-label="Principal id" />
              <select value={role} onChange={(e) => setRole(e.target.value as "viewer" | "editor")} aria-label="Role">
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button type="submit">Grant</button>
            </form>
            {sharing.data && (
              <>
                <ul className="grants" data-testid="grants">
                  <li>
                    <b>{sharing.data.ownerId}</b> <span className="muted">owner</span>
                  </li>
                  {sharing.data.grants
                    .filter((g) => g.revokedAt === undefined)
                    .map((g) => (
                      <li key={g.grantId}>
                        <b>{g.principalId}</b> <span className="muted">{g.role}</span>
                        <button className="ghost" onClick={() => revoke({ ref: w.rid, grantId: g.grantId }).catch(onError)}>
                          Revoke
                        </button>
                      </li>
                    ))}
                </ul>
                {sharing.data.requests.some((r) => r.status === "pending") && <h3>Access requests</h3>}
                <ul className="grants" data-testid="requests">
                  {sharing.data.requests
                    .filter((r) => r.status === "pending")
                    .map((r) => (
                      <li key={r.requestId}>
                        <b>{r.principalId}</b> <span className="muted">({r.principalType}) wants {r.role}</span>
                        {r.message && <q>{r.message}</q>}
                        <span className="row">
                          <button onClick={() => decide({ ref: w.rid, requestId: r.requestId, approve: true }).catch(onError)}>Approve</button>
                          <button className="ghost" onClick={() => decide({ ref: w.rid, requestId: r.requestId, approve: false }).catch(onError)}>
                            Deny
                          </button>
                        </span>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
