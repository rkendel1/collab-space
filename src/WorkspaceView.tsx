import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { Button, Checkbox, ConfirmAction, Dialog, EmptyState, Form, Loading, PageHeader, Select, StatusIndicator, Tabs, TextField } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { atLeast, participantPaint, paths, type AccessLevel } from "../shared/model";
import { Canvas } from "./Canvas";
import { Call } from "./collab/Call";
import { usePresence, useParticipants, type PresenceState } from "./presence";
import { useHostFeatures } from "./host";
import { WorkPanel, useWorkPanelState, type Detail } from "./Work";
import { absolute, errorCode, navigate } from "./util";
import type { Here } from "../shared/navigation";

interface Props {
  route: { ref: string; canvas?: string; object?: string; session?: string; decision?: string; commitment?: string };
  signedIn: boolean;
  principalId: string | null;
  onError: (e: unknown) => void;
  onInfo: (text: string) => void;
  /** What is on screen, by rid, for the Workplace link (shared/navigation.ts). */
  onHere?: (here: Here) => void;
}

const LEVEL_LABEL: Record<AccessLevel, string> = { admin: "Owner", write: "Can edit", read: "Read only" } as Record<AccessLevel, string>;

/** One name, asked for in a stack-ui Dialog (in place of window.prompt). */
function NameDialog(props: { id: string; title: string; label: string; initial: string; submitLabel: string; onSubmit: (name: string) => Promise<unknown> | void; onClose: () => void }) {
  const [value, setValue] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog id={props.id} open title={props.title} onClose={props.onClose}>
      <Form
        label={props.title}
        submitLabel={props.submitLabel}
        busy={busy}
        actions={<Button variant="ghost" label="Cancel" onClick={props.onClose} />}
        onSubmit={async () => {
          if (!value.trim()) return;
          setBusy(true);
          try {
            await props.onSubmit(value.trim());
            props.onClose();
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField id={`${props.id}-name`} label={props.label} value={value} onChange={setValue} maxlength={120} required />
      </Form>
    </Dialog>
  );
}

/**
 * The canvas fills the window below the Shell's bar: the workspace's height is the window's height less its own top,
 * measured (the Shell's layout is stack-ui's, so this product does not restyle it).
 */
function useFillViewport() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(320, window.innerHeight - top - 16)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    const ro = new ResizeObserver(fit);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => (window.removeEventListener("resize", fit), ro.disconnect());
  });
  return ref;
}

export function WorkspaceView({ route, signedIn, principalId, onError, onInfo, onHere }: Props) {
  const fill = useFillViewport();
  const ws = useQueryState(api.workspaces.get, { ref: route.ref });
  const canvases = useQueryState(api.canvases.list, ws.data ? { ref: ws.data.rid } : "skip");
  const [shareOpen, setShareOpen] = useState(false);
  const [asking, setAsking] = useState<null | "new-canvas" | "rename-canvas" | "delete-canvas" | "rename-workspace">(null);
  const createCanvas = useMutation(api.canvases.create);
  const updateCanvas = useMutation(api.canvases.update);
  const removeCanvas = useMutation(api.canvases.remove);
  const updateWs = useMutation(api.workspaces.update);

  // Presence: this tab's lease in the workspace, and everyone's (a live query over live leases only).
  const [activity, setActivity] = useState<PresenceState>({ activity: "viewing" });
  const onActivity = useCallback((s: PresenceState) => setActivity((p) => (p.canvas === s.canvas && p.activity === s.activity && p.object === s.object ? p : s)), []);
  const wsRid = ws.data?.rid ?? "";
  // Presence exists where the host provides it (FeltKit); an AppBoundry host has none (host:features, ADR 019).
  const features = useHostFeatures();
  const hasPresence = Boolean(features?.presence);
  // Calls, uploads, AI, integrations, facilitation and mentions run on FeltKit's runtime only (ADR 019).
  const extras = features?.host === "feltkit";
  const presenceOn = signedIn && Boolean(ws.data) && hasPresence;
  const { connection, lease, live } = usePresence(wsRid, presenceOn, activity);
  const people = useParticipants(wsRid, presenceOn);
  const participants = people.data?.participants ?? [];

  // An object address opens the canvas the object is on (it may not be the default one).
  const target = useQueryState(api.objects.get, route.object && !route.canvas ? { rid: route.object } : "skip");
  // Sessions, decisions and commitments open in the Work panel beside the canvas; the canvas stays as it was.
  const detail: Detail = route.session ? { kind: "session", rid: route.session } : route.decision ? { kind: "decision", rid: route.decision } : route.commitment ? { kind: "commitment", rid: route.commitment } : null;
  const [work, setWork] = useWorkPanelState(wsRid, detail);
  // The canvas last shown: opening a record in the Work panel keeps it on screen.
  const lastCanvas = useRef<string | null>(null);

  if (ws.error) return <AccessScreen code={errorCode(ws.error)} message={ws.error.message} refName={route.ref} signedIn={signedIn} onError={onError} />;
  if (!ws.data || !canvases.data) return <Loading what="workspace" />;

  const w = ws.data;
  const level = w.access.level as AccessLevel;
  const canWrite = atLeast(level, "write");
  const ref = w.slug ?? w.rid;
  const list = canvases.data.items;
  // An address names one resource. If it does not resolve, say so: never show another canvas in its place.
  if (route.canvas && !list.some((c) => c.rid === route.canvas)) {
    return <Missing what="canvas" workspaceHref={paths.workspace(ref)} />;
  }
  if (route.object && !route.canvas && target.error) {
    return <Missing what="object" workspaceHref={paths.workspace(ref)} />;
  }
  if (route.object && !route.canvas && !target.data) return <Loading what="object" />;
  const wanted = route.canvas ?? target.data?.canvasRid ?? (detail ? lastCanvas.current : null);
  const current = list.find((c) => c.rid === wanted) ?? list.find((c) => c.rid === w.config.defaultCanvas) ?? list[0]!;
  lastCanvas.current = current.rid;
  const close = () => setAsking(null);

  const here: Here = detail ? { surface: "workspace", type: detail.kind, workspaceRid: w.rid, id: detail.rid } : { surface: "workspace", type: "canvas", workspaceRid: w.rid, id: current.rid };

  return (
    <div className="collab-space-workspace" ref={fill}>
      {onHere && <ReportHere here={here} onHere={onHere} />}
      <div className="collab-space-workspace__bar">
        <div className="collab-space-workspace__title">
          <h1 data-testid="workspace-name">{w.name}</h1>
          <span className="collab-space-meta">
            <span data-testid="visibility" data-visibility={w.visibility}>
              {w.visibility === "public" ? "Public" : "Private"}
            </span>
            ·<span data-testid="access-level">{LEVEL_LABEL[level]}</span>
          </span>
          {canWrite && <Button variant="ghost" size="sm" label="Rename workspace" onClick={() => setAsking("rename-workspace")} />}
        </div>
        <Tabs
          label="Canvases"
          idPrefix="canvas"
          active={current.rid}
          tabs={list.map((c) => ({ id: c.rid, label: c.name, attrs: { "data-canvas": c.rid } }))}
          onSelect={(rid) => navigate(paths.canvas(ref, rid))}
        />
        {canWrite && (
          <div className="collab-space-row">
            <Button size="sm" label="New canvas" onClick={() => setAsking("new-canvas")} />
            <Button variant="ghost" size="sm" label="Rename canvas" onClick={() => setAsking("rename-canvas")} />
            {list.length > 1 && <Button variant="ghost" size="sm" label="Delete canvas" onClick={() => setAsking("delete-canvas")} />}
          </div>
        )}
        <Avatars participants={participants} principalId={principalId} connected={live && Boolean(lease)} signedIn={signedIn} available={features ? hasPresence : null} />
        <Button label="Work" attrs={{ "data-testid": "work-toggle", "aria-expanded": work.open ? "true" : "false" }} onClick={() => setWork((s) => ({ ...s, open: !s.open }))} />
        <Button label={level === "admin" ? "Share / invite" : "Share"} attrs={{ "aria-expanded": shareOpen ? "true" : "false" }} onClick={() => setShareOpen((v) => !v)} />
      </div>
      <div className="collab-space-workspace__body">
        {/* Over the board, not in the bar: the call outlives a change of canvas, and the bar has no room for it. */}
        {extras && principalId && (
          <div className="collab-space-calldock">
            <Call workspaceRid={w.rid} principalId={principalId} onError={onError} />
          </div>
        )}
        <Canvas key={current.rid} workspace={w} canvas={current} canvases={list} canWrite={canWrite} signedIn={signedIn} presence={presenceOn} focusObject={route.object} extras={extras} connection={connection} participants={participants} onActivity={onActivity} onError={onError} />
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

      {asking === "new-canvas" && (
        <NameDialog
          id="new-canvas"
          title="New canvas"
          label="Canvas name"
          initial={`Canvas ${list.length + 1}`}
          submitLabel="Create canvas"
          onClose={close}
          onSubmit={async (name) => {
            try {
              const c = await createCanvas({ ref: w.rid, name });
              navigate(paths.canvas(ref, c.rid));
            } catch (e) {
              onError(e);
            }
          }}
        />
      )}
      {asking === "rename-canvas" && (
        <NameDialog id="rename-canvas" title="Rename canvas" label="Canvas name" initial={current.name} submitLabel="Rename" onClose={close} onSubmit={(name) => (name !== current.name ? updateCanvas({ rid: current.rid, name }).catch(onError) : undefined)} />
      )}
      {asking === "rename-workspace" && (
        <NameDialog id="rename-workspace" title="Rename workspace" label="Workspace name" initial={w.name} submitLabel="Rename" onClose={close} onSubmit={(name) => (name !== w.name ? updateWs({ ref: w.rid, name }).catch(onError) : undefined)} />
      )}
      <ConfirmAction
        id="delete-canvas"
        open={asking === "delete-canvas"}
        title={`Delete “${current.name}”?`}
        consequences={["Everything on this canvas is deleted with it.", "Its history stays in the workspace's change log."]}
        confirmLabel="Delete canvas"
        onCancel={close}
        onConfirm={async () => {
          close();
          await removeCanvas({ rid: current.rid }).catch(onError);
          navigate(paths.workspace(ref));
        }}
      />
    </div>
  );
}

type Person = { principalId: string; displayName: string; color: string; type: string; connection: string; activity: string; canvasRid: string | null };

/**
 * Who is here now, one avatar per principal (several tabs count once), with the connection state of this tab.
 * The avatars are this product's own presence visualization; the connection state is a stack-ui StatusIndicator.
 */
function Avatars({ participants, principalId, connected, signedIn, available }: { participants: Person[]; principalId: string | null; connected: boolean; signedIn: boolean; available: boolean | null }) {
  // This host has no presence (an AppBoundry installation): say so, rather than "Reconnecting…".
  if (available === false)
    return (
      <div className="collab-space-presence" data-testid="participants" aria-label="People here now">
        <StatusIndicator label="Presence not available here" attrs={{ "data-testid": "presence-status", "data-connected": "false", "data-available": "false", title: "This installation's host does not provide live presence or cursors. Everything else is shared as usual." }} />
      </div>
    );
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
    <div className="collab-space-presence" data-testid="participants" aria-label="People here now">
      <StatusIndicator
        label={signedIn ? (connected ? "Connected" : "Reconnecting…") : "Not signed in"}
        attrs={{ "data-testid": "presence-status", "data-connected": connected ? "true" : "false", title: signedIn ? (connected ? "You appear to the others here" : "Reconnecting…") : "Sign in to appear to others" }}
      />
      <div className="collab-space-avatars">
        {list.slice(0, 6).map(({ p, tabs, active }) => (
          <span
            key={p.principalId}
            className={`collab-space-avatar ${active ? "" : "collab-space-avatar--idle"} ${p.type === "agent" ? "collab-space-avatar--agent" : ""}`}
            style={{ background: participantPaint(p.color) }}
            data-testid="avatar"
            data-principal={p.principalId}
            title={`${p.displayName}${p.principalId === principalId ? " (you)" : ""}${p.type === "agent" ? " · agent" : ""}${tabs > 1 ? ` · ${tabs} tabs` : ""} · ${active ? p.activity : "idle"}`}
          >
            {p.type === "agent" ? "⚙" : initials(p.displayName)}
          </span>
        ))}
        {list.length > 6 && <span className="collab-space-avatar collab-space-avatar--more">+{list.length - 6}</span>}
      </div>
      <span className="collab-space-muted" data-testid="participant-count">
        {list.length} here
      </span>
    </div>
  );
}

/** Tells the shell what is on screen, after render (a child so it runs after the early returns above). */
function ReportHere({ here, onHere }: { here: Here; onHere: (here: Here) => void }) {
  const key = JSON.stringify(here);
  useEffect(() => onHere(JSON.parse(key) as Here), [key, onHere]);
  return null;
}

/** An address inside a workspace that names nothing (it never existed, or it was deleted). */
function Missing({ what, workspaceHref }: { what: "canvas" | "object"; workspaceHref: string }) {
  return (
    <div className="collab-space-narrow" data-testid="missing-resource" data-missing={what}>
      <EmptyState headingLevel={1} title={`This ${what} does not exist`} body={`Nothing in this workspace has that ${what} address. It may have been deleted. Nothing else was opened in its place.`} />
      <Button variant="secondary" label="Open the workspace" onClick={() => navigate(workspaceHref)} />
    </div>
  );
}

function AccessScreen({ code, message, refName, signedIn, onError }: { code?: string; message: string; refName: string; signedIn: boolean; onError: (e: unknown) => void }) {
  const request = useMutation(api.sharing.requestAccess);
  const [sent, setSent] = useState<string | null>(null);
  const [note, setNote] = useState("");
  if (code === "NOT_FOUND") {
    return (
      <div className="collab-space-narrow">
        <EmptyState headingLevel={1} title="No such workspace" body={`Nothing here is addressed by “${refName}”.`} />
      </div>
    );
  }
  return (
    <div className="collab-space-narrow" data-testid="access-screen">
      <PageHeader title={signedIn ? "You don’t have access yet" : "This workspace is private"} description={message} />
      {signedIn ? (
        sent ? (
          <p data-testid="request-status">Request sent ({sent}). The owner will see it in the workspace’s Share panel.</p>
        ) : (
          <Form
            label="Request access"
            submitLabel="Request access"
            onSubmit={async () => {
              try {
                const r = await request({ ref: refName, role: "editor", message: note });
                setSent(r.status);
              } catch (err) {
                onError(err);
              }
            }}
          >
            <TextField id="access-note" label="Note" hint="Optional" value={note} onChange={setNote} placeholder="A note for the owner (optional)" maxlength={1000} />
          </Form>
        )
      ) : (
        <p>Sign in (top right), then request access. Knowing the address alone gives no access.</p>
      )}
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
    <section className="collab-space-side" aria-label="Share">
      <div className="collab-space-side__head">
        <h2>Share</h2>
        <Button variant="ghost" size="sm" label="Close" onClick={onClose} />
      </div>
      <div className="collab-space-stack">
        {addresses.map((a) => (
          <div key={a.label} className="collab-space-copy">
            <TextField id={`share-${a.testid}`} label={a.label} value={a.value} readOnly attrs={{ "data-testid": a.testid }} />
            <Button size="sm" label="Copy" onClick={() => copy(a.value)} />
          </div>
        ))}
        <p className="collab-space-muted">An address identifies the workspace; it never grants access. {principalId ? `You are ${principalId}.` : "You are not signed in."}</p>
      </div>
      {isAdmin && (
        <>
          <div className="collab-space-stack">
            <h3>Visibility</h3>
            <Checkbox
              id="share-public"
              label="Anyone with the address can read (public, read-only)"
              checked={w.visibility === "public"}
              attrs={{ "data-testid": "public-toggle" }}
              onChange={(on) => void updateWs({ ref: w.rid, visibility: on ? "public" : "private" }).catch(onError)}
            />
            <Form
              label="Slug"
              layout="inline"
              submitLabel="Set slug"
              submitVariant="secondary"
              onSubmit={async () => {
                try {
                  const next = await updateWs({ ref: w.rid, slug: slug.trim() || null });
                  navigate(next.paths.canonical, true);
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <TextField id="share-slug" label="Slug" value={slug} onChange={setSlug} placeholder="slug" />
            </Form>
          </div>
          <Participants workspaceRid={w.rid} principalId={principalId} onError={onError} />
          <Invitations workspaceRid={w.rid} copy={copy} onError={onError} />
          <div className="collab-space-stack">
            <h3>Add by principal id</h3>
            <p className="collab-space-muted">For an agent, or anyone whose id you know. Access starts at once.</p>
            <Form
              label="Grant access"
              layout="inline"
              submitLabel="Grant"
              onSubmit={async () => {
                if (!who.trim()) return;
                try {
                  await grant({ ref: w.rid, principalId: who.trim(), role });
                  setWho("");
                } catch (err) {
                  onError(err);
                }
              }}
            >
              <TextField id="grant-principal" label="Principal id" value={who} onChange={setWho} placeholder="lin, agent:scout" />
              <Select id="grant-role" label="Role" value={role} onChange={(v) => setRole(v as "viewer" | "editor")} options={[{ value: "viewer", label: "Viewer" }, { value: "editor", label: "Editor" }]} />
            </Form>
            {sharing.data && (
              <>
                {sharing.data.requests.some((r) => r.status === "pending") && <h3>Access requests</h3>}
                <ul className="collab-space-people" data-testid="requests">
                  {sharing.data.requests
                    .filter((r) => r.status === "pending")
                    .map((r) => (
                      <li key={r.requestId}>
                        <b>{r.principalId}</b> <span className="collab-space-muted">({r.principalType}) wants {r.role}</span>
                        {r.message && <q>{r.message}</q>}
                        <span className="collab-space-row">
                          <Button size="sm" variant="primary" label="Approve" onClick={() => void decide({ ref: w.rid, requestId: r.requestId, approve: true }).catch(onError)} />
                          <Button size="sm" variant="ghost" label="Deny" onClick={() => void decide({ ref: w.rid, requestId: r.requestId, approve: false }).catch(onError)} />
                        </span>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

const VIA: Record<string, string> = { direct: "added", request: "by request", invitation: "by invitation" };

/** Everyone with access, their role (changeable) and how they got it; revoking ends their presence too. */
function Participants({ workspaceRid, principalId, onError }: { workspaceRid: string; principalId: string | null; onError: (e: unknown) => void }) {
  const list = useQueryState(api.sharing.participants, { ref: workspaceRid });
  const changeRole = useMutation(api.sharing.changeRole);
  const revoke = useMutation(api.sharing.revoke);
  return (
    <div className="collab-space-stack">
      <h3>People and agents with access</h3>
      <ul className="collab-space-people" data-testid="grants">
        {list.data?.participants.map((p) => (
          <li key={p.grantId ?? "owner"} data-principal={p.principalId}>
            <span className="collab-space-swatch" style={{ background: participantPaint(p.color) }} />
            <b>{p.principalId}</b>
            {p.displayName && p.displayName !== p.principalId && <span className="collab-space-muted"> {p.displayName}</span>}
            {p.type === "agent" && <StatusIndicator label="agent" />}
            {p.principalId === principalId && <span className="collab-space-muted"> (you)</span>}
            {p.isOwner ? (
              <span className="collab-space-muted">owner</span>
            ) : (
              <>
                <Select
                  id={`role-${p.grantId}`}
                  label={`Role of ${p.principalId}`}
                  value={p.role}
                  onChange={(v) => void changeRole({ ref: workspaceRid, grantId: p.grantId!, role: v as "viewer" | "editor" | "owner" }).catch(onError)}
                  options={["viewer", "editor", "owner"]}
                />
                {p.via && <span className="collab-space-muted">{VIA[p.via] ?? p.via}</span>}
                <Button size="sm" variant="ghost" label="Revoke" onClick={() => void revoke({ ref: workspaceRid, grantId: p.grantId! }).catch(onError)} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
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
  const [days, setDays] = useState("7");
  const [forWhom, setForWhom] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const pending = (list.data?.items ?? []).filter((i) => i.state === "pending");
  const recent = (list.data?.items ?? []).filter((i) => i.state !== "pending").slice(0, 5);
  return (
    <div className="collab-space-stack">
      <h3>Invite</h3>
      <Form
        label="Invite"
        submitLabel="Create invite link"
        onSubmit={async () => {
          try {
            const r = await invite({ ref: workspaceRid, role, ttlMs: Number(days) * DAY, ...(forWhom.trim() ? { intendedFor: forWhom.trim() } : {}) });
            setLink(absolute(r.path));
            setForWhom("");
          } catch (err) {
            onError(err);
          }
        }}
      >
        <Select id="invite-role" label="Invitation role" value={role} onChange={(v) => setRole(v as "viewer" | "editor")} options={[{ value: "viewer", label: "Can view" }, { value: "editor", label: "Can edit" }]} />
        <Select id="invite-expiry" label="Invitation expiry" value={days} onChange={setDays} options={[{ value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} />
        <TextField id="invite-for" label="Invitation for" hint="Optional: only this principal id can accept it" value={forWhom} onChange={setForWhom} />
      </Form>
      {link && (
        <div className="collab-space-stack">
          <div className="collab-space-copy">
            <TextField id="invite-link" label="Invite link" value={link} readOnly attrs={{ "data-testid": "invite-link" }} />
            <Button size="sm" label="Copy" onClick={() => copy(link)} />
          </div>
          <p className="collab-space-muted">Shown once. It works once, until it expires, and only for a signed-in person{forWhom ? "" : " (the first to accept it)"}. Email delivery is not set up here: send the link yourself.</p>
        </div>
      )}
      {pending.length > 0 && <h3>Pending invitations</h3>}
      <ul className="collab-space-people" data-testid="invitations">
        {pending.map((i) => (
          <li key={i.rid}>
            <b>{i.role}</b> <span className="collab-space-muted">{i.intendedFor ? `for ${i.intendedFor}` : "anyone with the link"} · expires {new Date(i.expiresAt).toLocaleDateString()}</span>
            <Button size="sm" variant="ghost" label="Revoke" onClick={() => void revoke({ ref: workspaceRid, invitation: i.rid }).catch(onError)} />
          </li>
        ))}
      </ul>
      {recent.length > 0 && (
        <ul className="collab-space-people collab-space-muted" data-testid="invitations-done">
          {recent.map((i) => (
            <li key={i.rid}>
              {i.role} · {i.state}
              {i.acceptedBy ? ` by ${i.acceptedBy.displayName ?? i.acceptedBy.id}` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
