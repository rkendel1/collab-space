import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { atLeast, paths, type AccessLevel } from "../shared/model";
import { Canvas } from "./Canvas";
import { usePresence, useParticipants, type PresenceState } from "./presence";
import { WorkPanel, useWorkPanelState, type Detail } from "./Work";
import { absolute, errorCode, navigate } from "./util";

interface Props {
  route: { ref: string; canvas?: string; object?: string; session?: string; decision?: string; commitment?: string };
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

  // Presence: this tab's lease in the workspace, and everyone's (a live query over live leases only).
  const [activity, setActivity] = useState<PresenceState>({ activity: "viewing" });
  const onActivity = useCallback((s: PresenceState) => setActivity((p) => (p.canvas === s.canvas && p.activity === s.activity && p.object === s.object ? p : s)), []);
  const wsRid = ws.data?.rid ?? "";
  const presenceOn = signedIn && Boolean(ws.data);
  const { connection, lease, live } = usePresence(wsRid, presenceOn, activity);
  const people = useParticipants(wsRid, presenceOn);
  const participants = people.data?.participants ?? [];

  // An object address opens the canvas the object is on (it may not be the default one).
  const target = useQueryState(api.objects.get, route.object && !route.canvas ? { rid: route.object } : "skip");
  // Sessions, decisions and commitments open in the Work panel beside the canvas; the canvas stays as it was.
  const detail: Detail = route.session ? { kind: "session", rid: route.session } : route.decision ? { kind: "decision", rid: route.decision } : route.commitment ? { kind: "commitment", rid: route.commitment } : null;
  const [work, setWork] = useWorkPanelState(route.ref, detail);
  // The canvas last shown: opening a record in the Work panel keeps it on screen.
  const lastCanvas = useRef<string | null>(null);

  if (ws.error) return <AccessScreen code={errorCode(ws.error)} message={ws.error.message} refName={route.ref} signedIn={signedIn} onError={onError} />;
  if (!ws.data || !canvases.data) return <div className="center muted">Opening workspace…</div>;

  const w = ws.data;
  const level = w.access.level as AccessLevel;
  const canWrite = atLeast(level, "write");
  const ref = w.slug ?? w.rid;
  const list = canvases.data.items;
  const wanted = route.canvas ?? target.data?.canvasRid ?? (detail ? lastCanvas.current : null);
  const current = list.find((c) => c.rid === wanted) ?? list.find((c) => c.rid === w.config.defaultCanvas) ?? list[0]!;
  lastCanvas.current = current.rid;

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
        <Avatars participants={participants} principalId={principalId} connected={live && Boolean(lease)} signedIn={signedIn} />
        <button className="secondary" data-testid="work-toggle" onClick={() => setWork((s) => ({ ...s, open: !s.open }))} aria-expanded={work.open}>
          Work
        </button>
        <button className="secondary" onClick={() => setShareOpen((v) => !v)} aria-expanded={shareOpen}>
          {level === "admin" ? "Share / invite" : "Share"}
        </button>
      </div>
      <div className="ws-body">
        <Canvas key={current.rid} workspace={w} canvas={current} canWrite={canWrite} signedIn={signedIn} focusObject={route.object} connection={connection} participants={participants} onActivity={onActivity} onError={onError} />
        {work.open && (
          <WorkPanel
            workspace={w}
            canvases={list}
            canWrite={canWrite}
            signedIn={signedIn}
            tab={work.tab}
            detail={detail}
            onTab={(tab) => setWork((s) => ({ ...s, tab }))}
            onClose={() => {
              setWork((s) => ({ ...s, open: false }));
              if (detail) navigate(paths.canvas(ref, current.rid));
            }}
            onError={onError}
            onInfo={onInfo}
          />
        )}
        {shareOpen && <SharePanel workspace={w} level={level} principalId={principalId} onClose={() => setShareOpen(false)} onError={onError} onInfo={onInfo} />}
      </div>
    </div>
  );
}

type Person = { principalId: string; displayName: string; color: string; type: string; connection: string; activity: string; canvasRid: string | null };

/** Who is here now, one avatar per principal (several tabs count once), with the connection state of this tab. */
function Avatars({ participants, principalId, connected, signedIn }: { participants: Person[]; principalId: string | null; connected: boolean; signedIn: boolean }) {
  const byPrincipal = new Map<string, { p: Person; tabs: number; active: boolean }>();
  for (const p of participants) {
    const e = byPrincipal.get(p.principalId);
    if (e) {
      e.tabs++;
      e.active ||= p.activity !== "idle";
    } else byPrincipal.set(p.principalId, { p, tabs: 1, active: p.activity !== "idle" });
  }
  const list = [...byPrincipal.values()];
  const initials = (name: string) =>
    name
      .split(/[\s:._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((x) => x[0]!.toUpperCase())
      .join("");
  return (
    <div className="presence" data-testid="participants" aria-label="People here now">
      <span className={`presence-status ${connected ? "on" : ""}`} data-testid="presence-status" title={signedIn ? (connected ? "You appear to the others here" : "Reconnecting…") : "Sign in to appear to others"}>
        {signedIn ? (connected ? "Connected" : "Reconnecting…") : "Not signed in"}
      </span>
      <div className="avatars">
        {list.slice(0, 6).map(({ p, tabs, active }) => (
          <span
            key={p.principalId}
            className={`avatar ${active ? "" : "idle"} ${p.type === "agent" ? "agent" : ""}`}
            style={{ background: p.color }}
            data-testid="avatar"
            data-principal={p.principalId}
            title={`${p.displayName}${p.principalId === principalId ? " (you)" : ""}${p.type === "agent" ? " · agent" : ""}${tabs > 1 ? ` · ${tabs} tabs` : ""} · ${active ? p.activity : "idle"}`}
          >
            {p.type === "agent" ? "⚙" : initials(p.displayName)}
          </span>
        ))}
        {list.length > 6 && <span className="avatar more">+{list.length - 6}</span>}
      </div>
      <span className="muted presence-count" data-testid="participant-count">
        {list.length} here
      </span>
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
          <Participants workspaceRid={w.rid} principalId={principalId} onError={onError} />
          <Invitations workspaceRid={w.rid} copy={copy} onError={onError} />
          <section className="stack">
            <h3>Add by principal id</h3>
            <p className="hint">For an agent, or anyone whose id you know. Access starts at once.</p>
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

const VIA: Record<string, string> = { direct: "added", request: "by request", invitation: "by invitation" };

/** Everyone with access, their role (changeable) and how they got it; revoking ends their presence too. */
function Participants({ workspaceRid, principalId, onError }: { workspaceRid: string; principalId: string | null; onError: (e: unknown) => void }) {
  const list = useQueryState(api.sharing.participants, { ref: workspaceRid });
  const changeRole = useMutation(api.sharing.changeRole);
  const revoke = useMutation(api.sharing.revoke);
  return (
    <section className="stack">
      <h3>People and agents with access</h3>
      <ul className="grants" data-testid="grants">
        {list.data?.participants.map((p) => (
          <li key={p.grantId ?? "owner"} data-principal={p.principalId}>
            <span className="dot-color" style={{ background: p.color }} />
            <b>{p.principalId}</b>
            {p.displayName && p.displayName !== p.principalId && <span className="muted"> {p.displayName}</span>}
            {p.type === "agent" && <span className="badge">agent</span>}
            {p.principalId === principalId && <span className="muted"> (you)</span>}
            {p.isOwner ? (
              <span className="muted">owner</span>
            ) : (
              <>
                <select aria-label={`Role of ${p.principalId}`} value={p.role} onChange={(e) => changeRole({ ref: workspaceRid, grantId: p.grantId!, role: e.target.value as "viewer" | "editor" | "owner" }).catch(onError)}>
                  <option value="viewer">viewer</option>
                  <option value="editor">editor</option>
                  <option value="owner">owner</option>
                </select>
                {p.via && <span className="muted small">{VIA[p.via] ?? p.via}</span>}
                <button className="ghost" onClick={() => revoke({ ref: workspaceRid, grantId: p.grantId! }).catch(onError)}>
                  Revoke
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Invitation links: single use, expiring, optionally for one principal. The link is shown once, right after it
 * is made (the server keeps only a hash of its token). No email is sent: no verified mail integration exists
 * in this deployment, so the owner copies the link and sends it themselves.
 */
function Invitations({ workspaceRid, copy, onError }: { workspaceRid: string; copy: (t: string) => void; onError: (e: unknown) => void }) {
  const list = useQueryState(api.sharing.invitationList, { ref: workspaceRid });
  const invite = useMutation(api.sharing.invite);
  const revoke = useMutation(api.sharing.revokeInvitation);
  const [role, setRole] = useState<"viewer" | "editor">("editor");
  const [days, setDays] = useState(7);
  const [forWhom, setForWhom] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const pending = (list.data?.items ?? []).filter((i) => i.state === "pending");
  const recent = (list.data?.items ?? []).filter((i) => i.state !== "pending").slice(0, 5);
  return (
    <section className="stack">
      <h3>Invite</h3>
      <form
        className="grant-form wrap"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await invite({ ref: workspaceRid, role, ttlMs: days * DAY, ...(forWhom.trim() ? { intendedFor: forWhom.trim() } : {}) });
            setLink(absolute(r.path));
            setForWhom("");
          } catch (err) {
            onError(err);
          }
        }}
      >
        <select value={role} onChange={(e) => setRole(e.target.value as "viewer" | "editor")} aria-label="Invitation role">
          <option value="viewer">Can view</option>
          <option value="editor">Can edit</option>
        </select>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Invitation expiry">
          <option value={1}>1 day</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
        </select>
        <input value={forWhom} onChange={(e) => setForWhom(e.target.value)} placeholder="only for (principal id, optional)" aria-label="Invitation for" />
        <button type="submit">Create invite link</button>
      </form>
      {link && (
        <div className="stack">
          <div className="copy-row">
            <input readOnly value={link} data-testid="invite-link" onFocus={(e) => e.target.select()} />
            <button className="secondary" onClick={() => copy(link)}>
              Copy
            </button>
          </div>
          <p className="hint">Shown once. It works once, until it expires, and only for a signed-in person{forWhom ? "" : " (the first to accept it)"}. Email delivery is not set up here: send the link yourself.</p>
        </div>
      )}
      {pending.length > 0 && <h3>Pending invitations</h3>}
      <ul className="grants" data-testid="invitations">
        {pending.map((i) => (
          <li key={i.rid}>
            <b>{i.role}</b> <span className="muted">{i.intendedFor ? `for ${i.intendedFor}` : "anyone with the link"} · expires {new Date(i.expiresAt).toLocaleDateString()}</span>
            <button className="ghost" onClick={() => revoke({ ref: workspaceRid, invitation: i.rid }).catch(onError)}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
      {recent.length > 0 && (
        <ul className="grants muted small" data-testid="invitations-done">
          {recent.map((i) => (
            <li key={i.rid}>
              {i.role} · {i.state}
              {i.acceptedBy ? ` by ${i.acceptedBy.displayName ?? i.acceptedBy.id}` : ""}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
