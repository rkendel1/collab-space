/**
 * The Work panel (Slice 3): sessions, decisions, commitments and "My work", beside the canvas. It reads the same
 * functions agents use (continuity:view, continuity:mine, sessions/decisions/commitments) and writes through the
 * same revision-checked mutations: the browser holds no authority and no copy of its own.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { COMMITMENT_STATUSES, paths } from "../shared/model";
import { describeError, errorCode, navigate } from "./util";

export type WorkTab = "overview" | "sessions" | "decisions" | "commitments" | "mine";
export type Detail = { kind: "session" | "decision" | "commitment"; rid: string } | null;
type Ref = { kind: string; rid: string; seq?: number; relation?: string; note?: string; state?: string; path?: string | null; revision?: number; currentRevision?: number; deletedBy?: { id: string; displayName?: string }; addedBy?: { id: string; displayName?: string } };
type Actor = { id: string; type?: string; displayName?: string } | undefined | null;

interface Props {
  workspace: { rid: string; slug: string | null; name: string };
  canvases: { rid: string; name: string }[];
  canWrite: boolean;
  signedIn: boolean;
  tab: WorkTab;
  detail: Detail;
  onTab: (t: WorkTab) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
  onInfo: (t: string) => void;
}

const who = (a: Actor) => (a ? (a.displayName ?? a.id) + (a.type === "agent" ? " (agent)" : "") : "—");
const when = (t?: number | null) => (t ? new Date(t).toLocaleString() : "—");
const label = (s: string) => s.replace("_", " ");

/** A mutation result that refused a stale revision: say so plainly; the live data already shows the current state. */
function explain(e: unknown, onError: (e: unknown) => void, onInfo: (t: string) => void) {
  const err = e as { code?: string; details?: any };
  if (err?.code === "CONFLICT" && err.details?.reason === "stale_revision") {
    onInfo(`Someone else changed this first (${who(err.details.lastChangedBy)}). Nothing was saved; the panel now shows the current version.`);
  } else onError(e);
}

export function WorkPanel(p: Props) {
  const ref = p.workspace.slug ?? p.workspace.rid;
  const open = (kind: "session" | "decision" | "commitment", rid: string) => navigate(paths[kind](ref, rid));
  const tabs: [WorkTab, string][] = [
    ["overview", "Overview"],
    ["sessions", "Sessions"],
    ["decisions", "Decisions"],
    ["commitments", "Commitments"],
    ...(p.signedIn ? ([["mine", "My work"]] as [WorkTab, string][]) : []),
  ];
  return (
    <aside className="work" aria-label="Work" data-testid="work-panel">
      <div className="share-head">
        <h2>Work</h2>
        <button className="ghost" onClick={p.onClose} aria-label="Close work panel">
          ×
        </button>
      </div>
      <nav className="work-tabs" role="tablist">
        {tabs.map(([t, name]) => (
          <button key={t} role="tab" aria-selected={p.tab === t && !p.detail} className={p.tab === t && !p.detail ? "on" : ""} onClick={() => (p.detail ? (navigate(paths.workspace(ref)), p.onTab(t)) : p.onTab(t))}>
            {name}
          </button>
        ))}
      </nav>
      {p.detail ? (
        <DetailView {...p} detail={p.detail} wref={ref} open={open} />
      ) : p.tab === "overview" ? (
        <Overview {...p} wref={ref} open={open} />
      ) : p.tab === "sessions" ? (
        <Sessions {...p} wref={ref} open={open} />
      ) : p.tab === "decisions" ? (
        <Decisions {...p} wref={ref} open={open} />
      ) : p.tab === "commitments" ? (
        <Commitments {...p} wref={ref} open={open} />
      ) : (
        <MyWork {...p} wref={ref} open={open} />
      )}
    </aside>
  );
}

type Inner = Props & { wref: string; open: (kind: "session" | "decision" | "commitment", rid: string) => void };

/* ------------------------------------------------------------------ overview */

function Overview({ workspace, open }: Inner) {
  const v = useQueryState(api.continuity.view, { ref: workspace.rid, limit: 10 });
  if (v.error) return <p className="muted">{describeError(v.error)}</p>;
  if (!v.data) return <p className="muted">Loading…</p>;
  const d = v.data;
  return (
    <div className="work-body" data-testid="continuity-overview">
      <Section title={`Outstanding commitments (${d.commitments.counts.open + d.commitments.counts.in_progress + d.commitments.counts.blocked})`} testid="ov-commitments" empty="Nothing outstanding.">
        {d.commitments.outstanding.items.map((c) => (
          <Row key={c.rid} onClick={() => open("commitment", c.rid)} rid={c.rid} title={c.title} meta={`${c.assignee ? who(c.assignee) : "unassigned"}${c.dueDate ? ` · due ${c.dueDate}` : ""}`} status={c.status} />
        ))}
      </Section>
      <Section title={`Accepted decisions (${d.decisions.counts.accepted})`} testid="ov-accepted" empty="No accepted decisions yet.">
        {d.decisions.accepted.items.map((x) => (
          <Row key={x.rid} onClick={() => open("decision", x.rid)} rid={x.rid} title={x.title} meta={`accepted by ${who(x.decidedBy)} · ${when(x.decidedAt)}`} status={x.status} />
        ))}
      </Section>
      <Section title={`Proposed decisions (${d.decisions.counts.proposed})`} testid="ov-proposed" empty="No open proposals.">
        {d.decisions.proposed.items.map((x) => (
          <Row key={x.rid} onClick={() => open("decision", x.rid)} rid={x.rid} title={x.title} meta={`proposed by ${who(x.createdBy)}`} status={x.status} />
        ))}
      </Section>
      <Section title="Sessions" testid="ov-sessions" empty="No sessions. Work does not need one.">
        {[...d.sessions.active.items, ...d.sessions.planned.items, ...d.sessions.completed.items].map((x) => (
          <Row key={x.rid} onClick={() => open("session", x.rid)} rid={x.rid} title={x.title} meta={`${x.status}${x.startedAt ? ` · started ${when(x.startedAt)}` : x.scheduledStart ? ` · ${when(x.scheduledStart)}` : ""}`} status={x.status} />
        ))}
      </Section>
      <p className="muted small">Checkpoint: history #{d.checkpoint.seq}. Agents read this same view at /v1/workspaces/{workspace.rid}/continuity.</p>
    </div>
  );
}

function Section({ title, testid, empty, children }: { title: string; testid: string; empty: string; children: ReactNode[] }) {
  return (
    <section className="work-section" data-testid={testid}>
      <h3>{title}</h3>
      {children.length ? <ul className="work-list">{children}</ul> : <p className="muted small">{empty}</p>}
    </section>
  );
}

function Row({ title, meta, status, rid, onClick }: { title: string; meta: string; status: string; rid: string; onClick: () => void }) {
  return (
    <li data-rid={rid} data-status={status}>
      <button className="work-row" onClick={onClick}>
        <span className={`pill ${status}`}>{label(status)}</span>
        <span className="work-title">{title}</span>
        <span className="work-meta">{meta}</span>
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ lists + create forms */

function useAssignees(rid: string, canWrite: boolean) {
  const a = useQueryState(api.continuity.assignees, canWrite ? { ref: rid } : "skip");
  return a.data?.items ?? [];
}

function Sessions({ workspace, canvases, canWrite, open, onError }: Inner) {
  const list = useQueryState(api.sessions.list, { ref: workspace.rid, limit: 100 });
  const create = useMutation(api.sessions.create);
  const people = useAssignees(workspace.rid, canWrite);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [who_, setWho] = useState<string[]>([]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const s = await create({ ref: workspace.rid, title: title.trim(), canvases: chosen, participants: who_, ...(start ? { scheduledStart: new Date(start).getTime() } : {}) });
      setTitle("");
      open("session", s.rid);
    } catch (err) {
      onError(err);
    }
  };
  return (
    <div className="work-body">
      {canWrite && (
        <form className="work-form" onSubmit={submit} data-testid="session-form">
          <h3>Plan a session</h3>
          <input placeholder="Title (e.g. Q1 planning workshop)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Session title" />
          <label className="small">
            Scheduled start <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Scheduled start" />
          </label>
          <Checks label="Canvases" options={canvases.map((c) => ({ id: c.rid, name: c.name }))} value={chosen} onChange={setChosen} />
          <Checks label="Participants (you are included)" options={people.map((x) => ({ id: x.id, name: who(x) }))} value={who_} onChange={setWho} />
          <button type="submit" className="primary">
            Create session
          </button>
        </form>
      )}
      <Section title="Sessions" testid="sessions-list" empty="No sessions yet.">
        {(list.data?.items ?? []).map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("session", x.rid)} title={x.title} meta={`${x.status} · ${x.participants.length} participant(s)`} status={x.status} />
        ))}
      </Section>
    </div>
  );
}

function Checks({ label: l, options, value, onChange }: { label: string; options: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return null;
  return (
    <fieldset className="checks">
      <legend className="small">{l}</legend>
      {options.map((o) => (
        <label key={o.id} className="small">
          <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} /> {o.name}
        </label>
      ))}
    </fieldset>
  );
}

/** Choose evidence: objects on the canvases (by summary), decisions, sessions. References are pointers, not copies. */
function EvidencePicker({ workspaceRid, value, onChange }: { workspaceRid: string; value: { kind: string; rid: string; label: string }[]; onChange: (v: { kind: string; rid: string; label: string }[]) => void }) {
  const objects = useQueryState(api.objects.list, { ref: workspaceRid, limit: 200 });
  const decisions = useQueryState(api.decisions.list, { ref: workspaceRid, limit: 100 });
  const [pick, setPick] = useState("");
  const options = [
    ...(objects.data?.items ?? []).map((o) => ({ kind: "object", rid: o.rid, label: `${o.type}: ${o.summary.slice(0, 60) || "(empty)"}` })),
    ...(decisions.data?.items ?? []).map((d) => ({ kind: "decision", rid: d.rid, label: `decision: ${d.title}` })),
  ].filter((o) => !value.some((v) => v.rid === o.rid));
  return (
    <div className="evidence-picker" data-testid="evidence-picker">
      <span className="small">Evidence</span>
      {value.map((v) => (
        <span key={v.rid} className="chip" data-rid={v.rid}>
          {v.label}
          <button type="button" className="ghost" aria-label={`Remove ${v.label}`} onClick={() => onChange(value.filter((x) => x.rid !== v.rid))}>
            ×
          </button>
        </span>
      ))}
      <div className="row">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Evidence to add">
          <option value="">Choose an object or decision…</option>
          {options.map((o) => (
            <option key={o.rid} value={o.rid}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secondary"
          disabled={!pick}
          onClick={() => {
            const o = options.find((x) => x.rid === pick);
            if (o) onChange([...value, o]);
            setPick("");
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

function SessionSelect({ workspaceRid, value, onChange }: { workspaceRid: string; value: string; onChange: (v: string) => void }) {
  const list = useQueryState(api.sessions.list, { ref: workspaceRid, limit: 100 });
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Session">
      <option value="">No session</option>
      {(list.data?.items ?? []).map((x) => (
        <option key={x.rid} value={x.rid}>
          {x.title} ({x.status})
        </option>
      ))}
    </select>
  );
}

function DecisionForm({ workspace, session: fixed, onDone, onError }: { workspace: { rid: string }; session?: string; onDone: (rid: string) => void; onError: (e: unknown) => void }) {
  const propose = useMutation(api.decisions.propose);
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [session, setSession] = useState(fixed ?? "");
  const [refs, setRefs] = useState<{ kind: string; rid: string; label: string }[]>([]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const d = await propose({ ref: workspace.rid, title: title.trim(), statement, ...(session ? { session } : {}), refs: refs.map((r) => ({ kind: r.kind as "object", rid: r.rid, relation: "supports" as const })) });
      setTitle("");
      setStatement("");
      setRefs([]);
      onDone(d.rid);
    } catch (err) {
      onError(err);
    }
  };
  return (
    <form className="work-form" onSubmit={submit} data-testid="decision-form">
      <h3>Propose a decision</h3>
      <input placeholder="Decision (e.g. Ship CSV export first)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Decision title" />
      <textarea placeholder="Statement: what was decided, and its scope" value={statement} onChange={(e) => setStatement(e.target.value)} aria-label="Decision statement" rows={3} />
      {!fixed && <SessionSelect workspaceRid={workspace.rid} value={session} onChange={setSession} />}
      <EvidencePicker workspaceRid={workspace.rid} value={refs} onChange={setRefs} />
      <p className="muted small">It is recorded as proposed. Accepting it is a separate step.</p>
      <button type="submit" className="primary">
        Propose
      </button>
    </form>
  );
}

function Decisions({ workspace, canWrite, open, onError }: Inner) {
  const [status, setStatus] = useState<"" | "proposed" | "accepted" | "rejected" | "superseded">("");
  const list = useQueryState(api.decisions.list, { ref: workspace.rid, limit: 100, ...(status ? { status } : {}) });
  return (
    <div className="work-body">
      {canWrite && <DecisionForm workspace={workspace} onDone={(rid) => open("decision", rid)} onError={onError} />}
      <select value={status} onChange={(e) => setStatus(e.target.value as any)} aria-label="Filter decisions">
        <option value="">All decisions</option>
        {["proposed", "accepted", "rejected", "superseded"].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <Section title="Decisions" testid="decisions-list" empty="No decisions.">
        {(list.data?.items ?? []).map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("decision", x.rid)} title={x.title} meta={`${x.status} · by ${who(x.decidedBy ?? x.createdBy)}`} status={x.status} />
        ))}
      </Section>
    </div>
  );
}

function CommitmentForm({ workspace, canWrite, session: fixed, decision, onDone, onError }: { workspace: { rid: string }; canWrite: boolean; session?: string; decision?: { rid: string; title: string }; onDone: (rid: string) => void; onError: (e: unknown) => void }) {
  const create = useMutation(api.commitments.create);
  const people = useAssignees(workspace.rid, canWrite);
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const [session, setSession] = useState(fixed ?? "");
  const [refs, setRefs] = useState<{ kind: string; rid: string; label: string }[]>(decision ? [{ kind: "decision", rid: decision.rid, label: `decision: ${decision.title}` }] : []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const c = await create({ ref: workspace.rid, title: title.trim(), ...(assignee ? { assignee } : {}), ...(due ? { dueDate: due } : {}), ...(session ? { session } : {}), refs: refs.map((r) => ({ kind: r.kind as "object", rid: r.rid, relation: (r.kind === "decision" ? "source" : "supports") as "source" })) });
      setTitle("");
      setAssignee("");
      setDue("");
      onDone(c.rid);
    } catch (err) {
      onError(err);
    }
  };
  return (
    <form className="work-form" onSubmit={submit} data-testid="commitment-form">
      <h3>Add a commitment</h3>
      <input placeholder="What will be done" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Commitment title" />
      <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assignee">
        <option value="">Unassigned</option>
        {people.map((x) => (
          <option key={x.id} value={x.id}>
            {who(x)}
          </option>
        ))}
      </select>
      <label className="small">
        Due <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
      </label>
      {!fixed && <SessionSelect workspaceRid={workspace.rid} value={session} onChange={setSession} />}
      <EvidencePicker workspaceRid={workspace.rid} value={refs} onChange={setRefs} />
      <button type="submit" className="primary">
        Add commitment
      </button>
    </form>
  );
}

function Commitments({ workspace, canWrite, open, onError }: Inner) {
  const [filter, setFilter] = useState("outstanding");
  const list = useQueryState(api.commitments.list, { ref: workspace.rid, limit: 100, ...(filter === "outstanding" ? { outstanding: true } : filter ? { status: filter as "open" } : {}) });
  return (
    <div className="work-body">
      {canWrite && <CommitmentForm workspace={workspace} canWrite={canWrite} onDone={(rid) => open("commitment", rid)} onError={onError} />}
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter commitments">
        <option value="outstanding">Outstanding</option>
        <option value="">All</option>
        {COMMITMENT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {label(s)}
          </option>
        ))}
      </select>
      <Section title="Commitments" testid="commitments-list" empty="No commitments.">
        {(list.data?.items ?? []).map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={`${c.assignee ? who(c.assignee) : "unassigned"}${c.dueDate ? ` · due ${c.dueDate}` : ""}`} status={c.status} />
        ))}
      </Section>
    </div>
  );
}

/* ------------------------------------------------------------------ my work */

function MyWork({ workspace, open, onError, onInfo }: Inner) {
  const mine = useQueryState(api.continuity.mine, { ref: workspace.rid });
  const mark = useMutation(api.continuity.checkpoint);
  if (mine.error) return <p className="muted">{describeError(mine.error)}</p>;
  if (!mine.data) return <p className="muted">Loading…</p>;
  const m = mine.data;
  const overdue = new Set(m.overdue);
  return (
    <div className="work-body" data-testid="my-work">
      <Section title={`Assigned to me (${m.outstanding} outstanding)`} testid="mine-assigned" empty="Nothing is assigned to you.">
        {m.assignedToMe.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={`${label(c.status)}${c.dueDate ? ` · due ${c.dueDate}${overdue.has(c.rid) ? " (overdue)" : ""}` : ""}`} status={c.status} />
        ))}
      </Section>
      <Section title="Commitments I created" testid="mine-created" empty="None.">
        {m.createdByMe.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={`${label(c.status)} · ${c.assignee ? who(c.assignee) : "unassigned"}`} status={c.status} />
        ))}
      </Section>
      <Section title="Sessions I took part in" testid="mine-sessions" empty="None.">
        {m.sessions.map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("session", x.rid)} title={x.title} meta={x.status} status={x.status} />
        ))}
      </Section>
      <Section title="Decisions I own, proposed, decided or attended" testid="mine-decisions" empty="None.">
        {m.decisions.map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("decision", x.rid)} title={x.title} meta={x.status} status={x.status} />
        ))}
      </Section>
      <section className="work-section" data-testid="mine-changes">
        <h3>
          Changes since {m.checkpoint ? `you last marked this seen (${when(m.checkpoint.at)})` : "the beginning"} ({m.changesSince.items.length})
        </h3>
        {m.changesSince.items.length ? (
          <ul className="work-list changes">
            {m.changesSince.items.map((c) => (
              <li key={c.seq} data-op={c.op}>
                <span className="small">#{c.seq}</span> {c.op.replace(".", " ").replace("_", " ")} by {who(c.actor)} <span className="muted small">{when(c.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Nothing new.</p>
        )}
        {m.changesSince.other > 0 && <p className="muted small">and {m.changesSince.other} canvas change(s).</p>}
        <button
          className="secondary"
          data-testid="mark-seen"
          onClick={() =>
            mark({ ref: workspace.rid })
              .then((r) => onInfo(`Marked as seen up to #${r.seq}.`))
              .catch(onError)
          }
        >
          Mark all as seen
        </button>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ details */

function DetailView(p: Inner & { detail: NonNullable<Detail> }) {
  if (p.detail.kind === "session") return <SessionDetail {...p} rid={p.detail.rid} />;
  if (p.detail.kind === "decision") return <DecisionDetail {...p} rid={p.detail.rid} />;
  return <CommitmentDetail {...p} rid={p.detail.rid} />;
}

function NotAvailable({ error }: { error: unknown }) {
  return <p className="muted" data-testid="detail-unavailable">{errorCode(error) === "NOT_FOUND" ? "This record does not exist here." : describeError(error)}</p>;
}

function History({ rid }: { rid: string }) {
  const h = useQueryState(api.sessions.history, { rid });
  return (
    <details className="work-history" data-testid="record-history">
      <summary>History ({h.data?.items.length ?? "…"})</summary>
      <ul className="work-list changes">
        {(h.data?.items ?? []).map((c) => (
          <li key={c.seq}>
            r{c.toRevision ?? "?"} {c.op.split(".")[1]!.replace("_", " ")} by {who(c.actor)} <span className="muted small">{when(c.at)}</span>
            {c.fields && <span className="muted small"> · {c.fields.join(", ")}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Refs({ refs, wref, open }: { refs: Ref[]; wref: string; open: Inner["open"] }) {
  if (!refs.length) return <p className="muted small">No evidence referenced.</p>;
  return (
    <ul className="work-list refs" data-testid="refs">
      {refs.map((r) => (
        <li key={`${r.kind}${r.rid}${r.seq ?? ""}${r.relation}`} data-kind={r.kind} data-rid={r.rid} data-state={r.state ?? ""}>
          <span className="small">{r.relation}</span>{" "}
          {r.state === "deleted" ? (
            <span>
              {r.kind} {r.rid.slice(0, 9)}… <em className="muted">deleted by {who(r.deletedBy)}; its history is kept</em>
            </span>
          ) : r.kind === "object" || r.kind === "canvas" ? (
            <a href={r.path ?? "#"} onClick={(e) => (e.preventDefault(), r.path && navigate(r.path))}>
              {r.kind} on the canvas{r.revision ? ` (r${r.revision})` : ""}
            </a>
          ) : r.kind === "change" ? (
            <span>history #{r.seq}</span>
          ) : (
            <a href={r.path ?? "#"} onClick={(e) => (e.preventDefault(), open(r.kind as "decision", r.rid))}>
              {r.kind}
            </a>
          )}
          {r.state === "changed" && <span className="muted small"> · changed since (now r{r.currentRevision})</span>}
          {r.note && <q className="small">{r.note}</q>}
          <span className="muted small"> · added by {who(r.addedBy)}</span>
        </li>
      ))}
    </ul>
  );
}

function Labeled({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span className="muted small">{name}</span>
      <span>{children}</span>
    </div>
  );
}

function SessionDetail({ rid, workspace, canvases, canWrite, wref, open, onError, onInfo }: Inner & { rid: string }) {
  const q = useQueryState(api.sessions.get, { rid });
  const start = useMutation(api.sessions.start);
  const complete = useMutation(api.sessions.complete);
  const [adding, setAdding] = useState<"" | "decision" | "commitment">("");
  if (q.error) return <NotAvailable error={q.error} />;
  if (!q.data) return <p className="muted">Loading…</p>;
  const { session: x, decisions, commitments } = q.data;
  const names = new Map(canvases.map((c) => [c.rid, c.name]));
  return (
    <div className="work-body" data-testid="session-detail" data-rid={x.rid} data-status={x.status} data-revision={x.revision}>
      <h3 className="detail-title">{x.title}</h3>
      <span className={`pill ${x.status}`} data-testid="detail-status">
        {x.status}
      </span>
      {x.description && <p>{x.description}</p>}
      <Labeled name="Scheduled">{x.scheduledStart ? when(x.scheduledStart) : "—"}</Labeled>
      <Labeled name="Started">{x.startedAt ? `${when(x.startedAt)} by ${who(x.startedBy)}` : "—"}</Labeled>
      <Labeled name="Completed">{x.endedAt ? `${when(x.endedAt)} by ${who(x.endedBy)}` : "—"}</Labeled>
      <Labeled name="Participants">{x.participants.map((p) => who(p)).join(", ") || "—"}</Labeled>
      <div className="kv">
        <span className="muted small">Canvases</span>
        <span>
          {x.canvasRids.length
            ? x.canvasRids.map((c) => (
                <a key={c} href={paths.canvas(wref, c)} onClick={(e) => (e.preventDefault(), navigate(paths.canvas(wref, c)))} className="canvas-link">
                  {names.get(c) ?? "deleted canvas"}
                </a>
              ))
            : "—"}
        </span>
      </div>
      {canWrite && (
        <div className="row">
          {x.status === "planned" && (
            <button className="primary" onClick={() => start({ rid, baseRevision: x.revision }).catch((e) => explain(e, onError, onInfo))}>
              Start session
            </button>
          )}
          {x.status === "active" && (
            <button className="primary" onClick={() => complete({ rid, baseRevision: x.revision }).catch((e) => explain(e, onError, onInfo))}>
              Complete session
            </button>
          )}
          <button className="secondary" onClick={() => setAdding(adding === "decision" ? "" : "decision")}>
            Record decision
          </button>
          <button className="secondary" onClick={() => setAdding(adding === "commitment" ? "" : "commitment")}>
            Add commitment
          </button>
        </div>
      )}
      {adding === "decision" && <DecisionForm workspace={workspace} session={rid} onDone={() => setAdding("")} onError={onError} />}
      {adding === "commitment" && <CommitmentForm workspace={workspace} canWrite={canWrite} session={rid} onDone={() => setAdding("")} onError={onError} />}
      <Section title={`Decisions (${decisions.length})`} testid="session-decisions" empty="None recorded in this session.">
        {decisions.map((d) => (
          <Row key={d.rid} rid={d.rid} onClick={() => open("decision", d.rid)} title={d.title} meta={d.status} status={d.status} />
        ))}
      </Section>
      <Section title={`Commitments (${commitments.length})`} testid="session-commitments" empty="None recorded in this session.">
        {commitments.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={`${label(c.status)} · ${c.assignee ? who(c.assignee) : "unassigned"}`} status={c.status} />
        ))}
      </Section>
      <h4>References</h4>
      <Refs refs={x.refs} wref={wref} open={open} />
      <History rid={rid} />
    </div>
  );
}

function DecisionDetail({ rid, workspace, canWrite, wref, open, onError, onInfo }: Inner & { rid: string }) {
  const q = useQueryState(api.decisions.get, { rid });
  const accepted = useQueryState(api.decisions.list, canWrite ? { ref: workspace.rid, status: "accepted", limit: 100 } : "skip");
  const accept = useMutation(api.decisions.accept);
  const reject = useMutation(api.decisions.reject);
  const supersede = useMutation(api.decisions.supersede);
  const [note, setNote] = useState("");
  const [by, setBy] = useState("");
  const [follow, setFollow] = useState(false);
  if (q.error) return <NotAvailable error={q.error} />;
  if (!q.data) return <p className="muted">Loading…</p>;
  const d = q.data;
  const act = (f: Promise<unknown>) => f.then(() => setNote("")).catch((e) => explain(e, onError, onInfo));
  return (
    <div className="work-body" data-testid="decision-detail" data-rid={d.rid} data-status={d.status} data-revision={d.revision}>
      <h3 className="detail-title">{d.title}</h3>
      <span className={`pill ${d.status}`} data-testid="detail-status">
        {d.status}
      </span>
      {d.statement && <p className="statement">{d.statement}</p>}
      <Labeled name="Proposed">{`${when(d.createdAt)} by ${who(d.createdBy)}`}</Labeled>
      {d.decidedAt && <Labeled name={d.status === "rejected" ? "Rejected" : "Accepted"}>{`${when(d.decidedAt)} by ${who(d.decidedBy)}${d.decisionNote ? ` — “${d.decisionNote}”` : ""}`}</Labeled>}
      {d.owner && <Labeled name="Owner">{who(d.owner)}</Labeled>}
      {d.sessionRid && (
        <Labeled name="Session">
          <a href={paths.session(wref, d.sessionRid)} onClick={(e) => (e.preventDefault(), open("session", d.sessionRid!))}>
            open session
          </a>
        </Labeled>
      )}
      {d.supersededBy && (
        <Labeled name="Superseded by">
          <a href={paths.decision(wref, d.supersededBy)} onClick={(e) => (e.preventDefault(), open("decision", d.supersededBy!))} data-testid="superseded-by">
            the newer decision
          </a>
        </Labeled>
      )}
      {d.supersedes && (
        <Labeled name="Supersedes">
          <a href={paths.decision(wref, d.supersedes)} onClick={(e) => (e.preventDefault(), open("decision", d.supersedes!))}>
            the earlier decision
          </a>
        </Labeled>
      )}
      {canWrite && d.status === "proposed" && (
        <div className="work-form" data-testid="decide">
          <input placeholder="Note (why), optional" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Decision note" />
          <div className="row">
            <button className="primary" onClick={() => act(accept({ rid, baseRevision: d.revision, ...(note ? { note } : {}) }))}>
              Accept decision
            </button>
            <button className="secondary" onClick={() => act(reject({ rid, baseRevision: d.revision, ...(note ? { note } : {}) }))}>
              Reject
            </button>
          </div>
        </div>
      )}
      {canWrite && d.status === "accepted" && (
        <div className="row">
          <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Superseded by">
            <option value="">Superseded by…</option>
            {(accepted.data?.items ?? [])
              .filter((x) => x.rid !== d.rid)
              .map((x) => (
                <option key={x.rid} value={x.rid}>
                  {x.title}
                </option>
              ))}
          </select>
          <button className="secondary" disabled={!by} onClick={() => supersede({ rid, baseRevision: d.revision, by }).catch((e) => explain(e, onError, onInfo))}>
            Supersede
          </button>
          <button className="secondary" onClick={() => setFollow((v) => !v)}>
            Add commitment
          </button>
        </div>
      )}
      {follow && <CommitmentForm workspace={workspace} canWrite={canWrite} decision={{ rid: d.rid, title: d.title }} session={d.sessionRid} onDone={() => setFollow(false)} onError={onError} />}
      <h4>Evidence</h4>
      <Refs refs={d.refs} wref={wref} open={open} />
      <History rid={rid} />
    </div>
  );
}

function CommitmentDetail({ rid, workspace, canWrite, wref, open, onError, onInfo }: Inner & { rid: string }) {
  const q = useQueryState(api.commitments.get, { rid });
  const setStatus = useMutation(api.commitments.setStatus);
  const assign = useMutation(api.commitments.assign);
  const update = useMutation(api.commitments.update);
  const people = useAssignees(workspace.rid, canWrite);
  const [note, setNote] = useState("");
  const allowed = useMemo(() => {
    const s = q.data?.status;
    if (!s) return [];
    return s === "completed" || s === "cancelled" ? ["open"] : COMMITMENT_STATUSES.filter((x) => x !== s);
  }, [q.data?.status]);
  if (q.error) return <NotAvailable error={q.error} />;
  if (!q.data) return <p className="muted">Loading…</p>;
  const c = q.data;
  return (
    <div className="work-body" data-testid="commitment-detail" data-rid={c.rid} data-status={c.status} data-revision={c.revision}>
      <h3 className="detail-title">{c.title}</h3>
      <span className={`pill ${c.status}`} data-testid="detail-status">
        {label(c.status)}
      </span>
      {c.description && <p>{c.description}</p>}
      <Labeled name="Assignee">
        <span data-testid="assignee">{c.assignee ? who(c.assignee) : "unassigned"}</span>
      </Labeled>
      <Labeled name="Due">{c.dueDate ?? "—"}</Labeled>
      <Labeled name="Status set">{`${when(c.statusChangedAt)} by ${who(c.statusChangedBy)}${c.statusNote ? ` — “${c.statusNote}”` : ""}`}</Labeled>
      <Labeled name="Created">{`${when(c.createdAt)} by ${who(c.createdBy)}`}</Labeled>
      {c.sessionRid && (
        <Labeled name="Session">
          <a href={paths.session(wref, c.sessionRid)} onClick={(e) => (e.preventDefault(), open("session", c.sessionRid!))}>
            open session
          </a>
        </Labeled>
      )}
      {canWrite && (
        <div className="work-form" data-testid="commitment-actions">
          <div className="row">
            <select
              aria-label="Move to status"
              value=""
              onChange={(e) =>
                e.target.value &&
                setStatus({ rid, baseRevision: c.revision, status: e.target.value as "open", ...(note ? { note } : {}) })
                  .then(() => setNote(""))
                  .catch((err) => explain(err, onError, onInfo))
              }
            >
              <option value="">Move to…</option>
              {allowed.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
            <input placeholder="Note, optional" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Status note" />
          </div>
          <div className="row">
            <select aria-label="Reassign" value={c.assignee?.id ?? ""} onChange={(e) => assign({ rid, baseRevision: c.revision, assignee: e.target.value || null }).catch((err) => explain(err, onError, onInfo))}>
              <option value="">Unassigned</option>
              {people.map((x) => (
                <option key={x.id} value={x.id}>
                  {who(x)}
                </option>
              ))}
              {c.assignee && !people.some((x) => x.id === c.assignee!.id) && <option value={c.assignee.id}>{who(c.assignee)} (no longer has access)</option>}
            </select>
            <input type="date" aria-label="Change due date" value={c.dueDate ?? ""} onChange={(e) => update({ rid, baseRevision: c.revision, dueDate: e.target.value || null }).catch((err) => explain(err, onError, onInfo))} />
          </div>
        </div>
      )}
      <h4>References</h4>
      <Refs refs={c.refs} wref={wref} open={open} />
      <History rid={rid} />
    </div>
  );
}

/** Keeps the panel's open state and tab per workspace across reloads (this browser tab only). */
export function useWorkPanelState(workspaceRid: string, detail: Detail) {
  const key = `work:${workspaceRid}`;
  const [state, setState] = useState<{ open: boolean; tab: WorkTab }>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? "") as { open: boolean; tab: WorkTab };
    } catch {
      return { open: false, tab: "overview" };
    }
  });
  useEffect(() => {
    if (detail && !state.open) setState((s) => ({ ...s, open: true }));
  }, [detail?.rid]);
  useEffect(() => {
    if (workspaceRid) sessionStorage.setItem(key, JSON.stringify(state));
  }, [key, state]);
  return [state, setState] as const;
}
