/**
 * The Work panel (Slice 3): sessions, decisions, commitments and "My work", beside the canvas. It reads the same
 * functions agents use (continuity:view, continuity:mine, sessions/decisions/commitments) and writes through the
 * same revision-checked mutations: the browser holds no authority and no copy of its own.
 * Every control, notice, list of activity and record summary is a stack-ui component.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { ActivityTimeline, Button, Checkbox, ErrorPanel, FieldGroup, Form, Loading, MetadataList, Select, StatusIndicator, TabPanel, Tabs, TextField, type MetadataItem } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { COMMITMENT_STATUSES, paths } from "../shared/model";
import { describeError, errorCode, navigate } from "./util";
import { Consumers, OriginPanel, PromoteDialog } from "./Promotion";
import { sourceStatus, useHostFeatures } from "./host";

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
/**
 * A lifecycle state. stack-ui 0.11.0 maps no Collab Space fields, so this is a label-only StatusIndicator (shown in
 * the neutral "unknown" tone). The mappings are proposed to stack-ui; see docs/STACK-UI.md.
 */
const State = ({ status, testid }: { status: string; testid?: string }) => <StatusIndicator label={label(status)} attrs={testid ? { "data-testid": testid } : undefined} />;
/**
 * The browser's date inputs. stack-ui's TextField passes `type` through to the input, but 0.11.0's declarations list
 * only text-like types; the cast is recorded in docs/STACK-UI.md and retired when stack-ui declares date types.
 */
const DATE = "date" as "text";
const DATETIME = "datetime-local" as "text";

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
  const tabs: { id: WorkTab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "sessions", label: "Sessions" },
    { id: "decisions", label: "Decisions" },
    { id: "commitments", label: "Commitments" },
    ...(p.signedIn ? [{ id: "mine" as WorkTab, label: "My work" }] : []),
  ];
  const active = p.detail ? undefined : p.tab;
  return (
    <section className="collab-space-side collab-space-work" aria-label="Work" data-testid="work-panel">
      <div className="collab-space-side__head">
        <h2>Work</h2>
        <Button variant="ghost" size="sm" label="Close" attrs={{ "aria-label": "Close work panel" }} onClick={p.onClose} />
      </div>
      <Tabs label="Work views" idPrefix="work" panelId="work-view" active={active} tabs={tabs} onSelect={(t) => (p.onTab(t as WorkTab), p.detail ? navigate(paths.workspace(ref)) : undefined)} />
      <TabPanel id="work-view" idPrefix="work" active={active} className="collab-space-work__body">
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
      </TabPanel>
    </section>
  );
}

type Inner = Props & { wref: string; open: (kind: "session" | "decision" | "commitment", rid: string) => void };

/* ------------------------------------------------------------------ overview */

function Overview({ workspace, open }: Inner) {
  const v = useQueryState(api.continuity.view, { ref: workspace.rid, limit: 10 });
  if (v.error) return <ErrorPanel title="Continuity could not be loaded" message={describeError(v.error)} />;
  if (!v.data) return <Loading what="continuity" />;
  const d = v.data;
  return (
    <div className="collab-space-stack" data-testid="continuity-overview">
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
          <Row key={x.rid} onClick={() => open("session", x.rid)} rid={x.rid} title={x.title} meta={x.startedAt ? `started ${when(x.startedAt)}` : x.scheduledStart ? when(x.scheduledStart) : ""} status={x.status} />
        ))}
      </Section>
      <p className="collab-space-muted">Checkpoint: history #{d.checkpoint.seq}. Agents read this same view at /v1/workspaces/{workspace.rid}/continuity.</p>
    </div>
  );
}

function Section({ title, testid, empty, children }: { title: string; testid: string; empty: string; children: ReactNode[] }) {
  return (
    <section className="collab-space-work__section" data-testid={testid}>
      <h3>{title}</h3>
      {children.length ? <ul className="collab-space-records">{children}</ul> : <p className="collab-space-muted">{empty}</p>}
    </section>
  );
}

/** One record in a list: a stack-ui Button that opens it, with its state as a StatusIndicator. */
function Row({ title, meta, status, rid, onClick }: { title: string; meta: string; status: string; rid: string; onClick: () => void }) {
  return (
    <li data-rid={rid} data-status={status}>
      <Button
        variant="ghost"
        className="collab-space-record"
        onClick={onClick}
        label={
          <span className="collab-space-record__inner">
            <State status={status} />
            <span className="collab-space-record__title">{title}</span>
            {meta && <span className="collab-space-record__meta">{meta}</span>}
          </span>
        }
      />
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
  const submit = async () => {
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
    <div className="collab-space-stack">
      {canWrite && (
        <Form label="Plan a session" submitLabel="Create session" onSubmit={() => void submit()} attrs={{ "data-testid": "session-form" }}>
          <h3>Plan a session</h3>
          <TextField id="session-title" label="Session title" placeholder="Q1 planning workshop" value={title} onChange={setTitle} required />
          <TextField id="session-start" label="Scheduled start" type={DATETIME} value={start} onChange={setStart} />
          <Checks id="session-canvases" legend="Canvases" options={canvases.map((c) => ({ id: c.rid, name: c.name }))} value={chosen} onChange={setChosen} />
          <Checks id="session-people" legend="Participants (you are included)" options={people.map((x) => ({ id: x.id, name: who(x) }))} value={who_} onChange={setWho} />
        </Form>
      )}
      <Section title="Sessions" testid="sessions-list" empty="No sessions yet.">
        {(list.data?.items ?? []).map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("session", x.rid)} title={x.title} meta={`${x.participants.length} participant(s)`} status={x.status} />
        ))}
      </Section>
    </div>
  );
}

function Checks({ id, legend, options, value, onChange }: { id: string; legend: string; options: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!options.length) return null;
  return (
    <FieldGroup id={id} legend={legend}>
      {options.map((o, i) => (
        <Checkbox key={o.id} id={`${id}-${i}`} label={o.name} checked={value.includes(o.id)} onChange={(on) => onChange(on ? [...value, o.id] : value.filter((x) => x !== o.id))} />
      ))}
    </FieldGroup>
  );
}

/** Choose evidence: objects on the canvases (by summary), decisions, sessions. References are pointers, not copies. */
function EvidencePicker({ id, workspaceRid, value, onChange }: { id: string; workspaceRid: string; value: { kind: string; rid: string; label: string }[]; onChange: (v: { kind: string; rid: string; label: string }[]) => void }) {
  const objects = useQueryState(api.objects.list, { ref: workspaceRid, limit: 200 });
  const decisions = useQueryState(api.decisions.list, { ref: workspaceRid, limit: 100 });
  const [pick, setPick] = useState("");
  const options = [
    ...(objects.data?.items ?? []).map((o) => ({ kind: "object", rid: o.rid, label: `${o.type}: ${o.summary.slice(0, 60) || "(empty)"}` })),
    ...(decisions.data?.items ?? []).map((d) => ({ kind: "decision", rid: d.rid, label: `decision: ${d.title}` })),
  ].filter((o) => !value.some((v) => v.rid === o.rid));
  return (
    <FieldGroup id={id} legend="Evidence" hint="References point at the record; nothing is copied." attrs={{ "data-testid": "evidence-picker" }}>
      {value.length > 0 && (
        <ul className="collab-space-records">
          {value.map((v) => (
            <li key={v.rid} data-rid={v.rid}>
              {v.label} <Button variant="ghost" size="sm" label="Remove" attrs={{ "aria-label": `Remove ${v.label}` }} onClick={() => onChange(value.filter((x) => x.rid !== v.rid))} />
            </li>
          ))}
        </ul>
      )}
      <div className="collab-space-row">
        <Select id={`${id}-pick`} label="Evidence to add" value={pick} onChange={setPick} options={[{ value: "", label: "Choose an object or decision…" }, ...options.map((o) => ({ value: o.rid, label: o.label }))]} />
        <Button
          size="sm"
          label="Add"
          disabled={!pick}
          onClick={() => {
            const o = options.find((x) => x.rid === pick);
            if (o) onChange([...value, o]);
            setPick("");
          }}
        />
      </div>
    </FieldGroup>
  );
}

function SessionSelect({ id, workspaceRid, value, onChange }: { id: string; workspaceRid: string; value: string; onChange: (v: string) => void }) {
  const list = useQueryState(api.sessions.list, { ref: workspaceRid, limit: 100 });
  return <Select id={id} label="Session" value={value} onChange={onChange} options={[{ value: "", label: "No session" }, ...(list.data?.items ?? []).map((x) => ({ value: x.rid, label: `${x.title} (${label(x.status)})` }))]} />;
}

function DecisionForm({ workspace, session: fixed, onDone, onError }: { workspace: { rid: string }; session?: string; onDone: (rid: string) => void; onError: (e: unknown) => void }) {
  const propose = useMutation(api.decisions.propose);
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [session, setSession] = useState(fixed ?? "");
  const [refs, setRefs] = useState<{ kind: string; rid: string; label: string }[]>([]);
  const submit = async () => {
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
    <Form label="Propose a decision" submitLabel="Propose" onSubmit={() => void submit()} attrs={{ "data-testid": "decision-form" }}>
      <h3>Propose a decision</h3>
      <TextField id="decision-title" label="Decision title" placeholder="Ship CSV export first" value={title} onChange={setTitle} required />
      <TextField id="decision-statement" label="Decision statement" hint="What was decided, and its scope" multiline rows={3} value={statement} onChange={setStatement} />
      {!fixed && <SessionSelect id="decision-session" workspaceRid={workspace.rid} value={session} onChange={setSession} />}
      <EvidencePicker id="decision-evidence" workspaceRid={workspace.rid} value={refs} onChange={setRefs} />
      <p className="collab-space-muted">It is recorded as proposed. Accepting it is a separate step.</p>
    </Form>
  );
}

function Decisions({ workspace, canWrite, open, onError }: Inner) {
  const [status, setStatus] = useState<"" | "proposed" | "accepted" | "rejected" | "superseded">("");
  const list = useQueryState(api.decisions.list, { ref: workspace.rid, limit: 100, ...(status ? { status } : {}) });
  const [promoting, setPromoting] = useState(false);
  // Whether this installation can read Meetings at all (host:features): unconfigured is said, not discovered by failing.
  const meetings = sourceStatus(useHostFeatures(), "meetings");
  return (
    <div className="collab-space-stack">
      {canWrite && <DecisionForm workspace={workspace} onDone={(rid) => open("decision", rid)} onError={onError} />}
      {canWrite && meetings === "available" && <Button label="Promote from Meetings…" attrs={{ "data-testid": "promote-open" }} onClick={() => setPromoting(true)} />}
      {canWrite && (meetings === "not_configured" || meetings === "not_granted") && (
        <StatusIndicator
          label={meetings === "not_granted" ? "Meetings: not granted here" : "Meetings: not configured here"}
          attrs={{ "data-testid": "promote-unconfigured", "data-status": meetings, title: meetings === "not_granted" ? "This installation's operator bound Meetings but has not granted Collab Space access to it. Promotion is off; everything else works." : "This installation has no Meetings binding. Promotion is off; everything else works." }}
        />
      )}
      {promoting && <PromoteDialog workspaceRid={workspace.rid} onClose={() => setPromoting(false)} onDone={(rid) => (setPromoting(false), open("decision", rid))} />}
      <Select id="decision-filter" label="Filter decisions" value={status} onChange={(v) => setStatus(v as typeof status)} options={[{ value: "", label: "All decisions" }, "proposed", "accepted", "rejected", "superseded"]} />
      <Section title="Decisions" testid="decisions-list" empty="No decisions.">
        {(list.data?.items ?? []).map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("decision", x.rid)} title={x.title} meta={`${x.origin ? `from ${x.origin.reference.application.id} · ` : ""}by ${who(x.decidedBy ?? x.createdBy)}`} status={x.status} />
        ))}
      </Section>
    </div>
  );
}

function CommitmentForm({ id, workspace, canWrite, session: fixed, decision, onDone, onError }: { id: string; workspace: { rid: string }; canWrite: boolean; session?: string; decision?: { rid: string; title: string }; onDone: (rid: string) => void; onError: (e: unknown) => void }) {
  const create = useMutation(api.commitments.create);
  const people = useAssignees(workspace.rid, canWrite);
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const [session, setSession] = useState(fixed ?? "");
  const [refs, setRefs] = useState<{ kind: string; rid: string; label: string }[]>(decision ? [{ kind: "decision", rid: decision.rid, label: `decision: ${decision.title}` }] : []);
  const submit = async () => {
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
    <Form label="Add a commitment" submitLabel="Add commitment" onSubmit={() => void submit()} attrs={{ "data-testid": "commitment-form" }}>
      <h3>Add a commitment</h3>
      <TextField id={`${id}-title`} label="Commitment title" placeholder="What will be done" value={title} onChange={setTitle} required />
      <Select id={`${id}-assignee`} label="Assignee" value={assignee} onChange={setAssignee} options={[{ value: "", label: "Unassigned" }, ...people.map((x) => ({ value: x.id, label: who(x) }))]} />
      <TextField id={`${id}-due`} label="Due date" type={DATE} value={due} onChange={setDue} />
      {!fixed && <SessionSelect id={`${id}-session`} workspaceRid={workspace.rid} value={session} onChange={setSession} />}
      <EvidencePicker id={`${id}-evidence`} workspaceRid={workspace.rid} value={refs} onChange={setRefs} />
    </Form>
  );
}

function Commitments({ workspace, canWrite, open, onError }: Inner) {
  const [filter, setFilter] = useState("outstanding");
  const list = useQueryState(api.commitments.list, { ref: workspace.rid, limit: 100, ...(filter === "outstanding" ? { outstanding: true } : filter ? { status: filter as "open" } : {}) });
  return (
    <div className="collab-space-stack">
      {canWrite && <CommitmentForm id="commitment-new" workspace={workspace} canWrite={canWrite} onDone={(rid) => open("commitment", rid)} onError={onError} />}
      <Select id="commitment-filter" label="Filter commitments" value={filter} onChange={setFilter} options={[{ value: "outstanding", label: "Outstanding" }, { value: "", label: "All" }, ...COMMITMENT_STATUSES.map((s) => ({ value: s, label: label(s) }))]} />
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
  if (mine.error) return <ErrorPanel title="My work could not be loaded" message={describeError(mine.error)} />;
  if (!mine.data) return <Loading what="your work" />;
  const m = mine.data;
  const overdue = new Set(m.overdue);
  return (
    <div className="collab-space-stack" data-testid="my-work">
      <Section title={`Assigned to me (${m.outstanding} outstanding)`} testid="mine-assigned" empty="Nothing is assigned to you.">
        {m.assignedToMe.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={c.dueDate ? `due ${c.dueDate}${overdue.has(c.rid) ? " (overdue)" : ""}` : ""} status={c.status} />
        ))}
      </Section>
      <Section title="Commitments I created" testid="mine-created" empty="None.">
        {m.createdByMe.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={c.assignee ? who(c.assignee) : "unassigned"} status={c.status} />
        ))}
      </Section>
      <Section title="Sessions I took part in" testid="mine-sessions" empty="None.">
        {m.sessions.map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("session", x.rid)} title={x.title} meta="" status={x.status} />
        ))}
      </Section>
      <Section title="Decisions I own, proposed, decided or attended" testid="mine-decisions" empty="None.">
        {m.decisions.map((x) => (
          <Row key={x.rid} rid={x.rid} onClick={() => open("decision", x.rid)} title={x.title} meta="" status={x.status} />
        ))}
      </Section>
      <section className="collab-space-work__section" data-testid="mine-changes">
        <h3>
          Changes since {m.checkpoint ? `you last marked this seen (${when(m.checkpoint.at)})` : "the beginning"} ({m.changesSince.items.length})
        </h3>
        <ActivityTimeline
          label="Changes since your checkpoint"
          emptyTitle="Nothing new."
          headingLevel={4}
          items={m.changesSince.items.map((c) => ({
            id: String(c.seq),
            at: c.at,
            actor: who(c.actor),
            summary: `#${c.seq} ${c.op.replace(".", " ").replace("_", " ")}`,
            attrs: { "data-op": c.op },
          }))}
        />
        {m.changesSince.other > 0 && <p className="collab-space-muted">and {m.changesSince.other} canvas change(s).</p>}
        <Button
          label="Mark all as seen"
          attrs={{ "data-testid": "mark-seen" }}
          onClick={() =>
            void mark({ ref: workspace.rid })
              .then((r) => onInfo(`Marked as seen up to #${r.seq}.`))
              .catch(onError)
          }
        />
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
  return <ErrorPanel title="Not available" message={errorCode(error) === "NOT_FOUND" ? "This record does not exist here." : describeError(error)} attrs={{ "data-testid": "detail-unavailable" }} />;
}

/** A record's history, newest first: the same entries agents read at /v1/{kind}/{rid}/history. */
function History({ rid }: { rid: string }) {
  const h = useQueryState(api.sessions.history, { rid });
  return (
    <details className="collab-space-history" data-testid="record-history">
      <summary>History ({h.data?.items.length ?? "…"})</summary>
      <ActivityTimeline
        label="Record history"
        headingLevel={4}
        loading={!h.data && !h.error}
        error={h.error ? describeError(h.error) : undefined}
        items={(h.data?.items ?? []).map((c) => ({
          id: String(c.seq),
          at: c.at,
          summary: `r${c.toRevision ?? "?"} ${c.op.split(".")[1]!.replace("_", " ")} by ${who(c.actor)}`,
          detail: c.fields ? `Changed: ${c.fields.join(", ")}` : undefined,
          attrs: { "data-op": c.op },
        }))}
      />
    </details>
  );
}

function Refs({ refs, open }: { refs: Ref[]; open: Inner["open"] }) {
  if (!refs.length) return <p className="collab-space-muted">No evidence referenced.</p>;
  return (
    <ul className="collab-space-records collab-space-refs" data-testid="refs">
      {refs.map((r) => (
        <li key={`${r.kind}${r.rid}${r.seq ?? ""}${r.relation}`} data-kind={r.kind} data-rid={r.rid} data-state={r.state ?? ""}>
          <StatusIndicator label={r.relation ?? "related"} />{" "}
          {r.state === "deleted" ? (
            <span>
              {r.kind} {r.rid.slice(0, 9)}… <em className="collab-space-muted">deleted by {who(r.deletedBy)}; its history is kept</em>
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
          {r.state === "changed" && <span className="collab-space-muted"> · changed since (now r{r.currentRevision})</span>}
          {r.note && <q>{r.note}</q>}
          <span className="collab-space-muted"> · added by {who(r.addedBy)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A record's heading: its title and its lifecycle state. */
function RecordHead({ title, status }: { title: string; status: string }) {
  return (
    <div className="collab-space-record-head">
      <h3>{title}</h3>
      <State status={status} testid="detail-status" />
    </div>
  );
}

function SessionDetail({ rid, workspace, canvases, canWrite, wref, open, onError, onInfo }: Inner & { rid: string }) {
  const q = useQueryState(api.sessions.get, { rid });
  const start = useMutation(api.sessions.start);
  const complete = useMutation(api.sessions.complete);
  const [adding, setAdding] = useState<"" | "decision" | "commitment">("");
  if (q.error) return <NotAvailable error={q.error} />;
  if (!q.data) return <Loading what="session" />;
  const { session: x, decisions, commitments } = q.data;
  const names = new Map(canvases.map((c) => [c.rid, c.name]));
  const items: MetadataItem[] = [
    { label: "Scheduled", value: x.scheduledStart ? when(x.scheduledStart) : null },
    { label: "Started", value: x.startedAt ? `${when(x.startedAt)} by ${who(x.startedBy)}` : null },
    { label: "Completed", value: x.endedAt ? `${when(x.endedAt)} by ${who(x.endedBy)}` : null },
    { label: "Participants", value: x.participants.map((p) => who(p)).join(", ") || null },
    {
      label: "Canvases",
      value: x.canvasRids.length
        ? x.canvasRids.map((c, i) => (
            <span key={c}>
              {i > 0 && ", "}
              <a href={paths.canvas(wref, c)} onClick={(e) => (e.preventDefault(), navigate(paths.canvas(wref, c)))}>
                {names.get(c) ?? "deleted canvas"}
              </a>
            </span>
          ))
        : null,
    },
  ];
  return (
    <div className="collab-space-stack" data-testid="session-detail" data-rid={x.rid} data-status={x.status} data-revision={x.revision}>
      <RecordHead title={x.title} status={x.status} />
      {x.description && <p>{x.description}</p>}
      <MetadataList items={items} />
      {canWrite && (
        <div className="collab-space-row">
          {x.status === "planned" && <Button variant="primary" label="Start session" onClick={() => void start({ rid, baseRevision: x.revision }).catch((e) => explain(e, onError, onInfo))} />}
          {x.status === "active" && <Button variant="primary" label="Complete session" onClick={() => void complete({ rid, baseRevision: x.revision }).catch((e) => explain(e, onError, onInfo))} />}
          <Button label="Record decision" attrs={{ "aria-expanded": adding === "decision" ? "true" : "false" }} onClick={() => setAdding(adding === "decision" ? "" : "decision")} />
          <Button label="Add commitment" attrs={{ "aria-expanded": adding === "commitment" ? "true" : "false" }} onClick={() => setAdding(adding === "commitment" ? "" : "commitment")} />
        </div>
      )}
      {adding === "decision" && <DecisionForm workspace={workspace} session={rid} onDone={() => setAdding("")} onError={onError} />}
      {adding === "commitment" && <CommitmentForm id="commitment-session" workspace={workspace} canWrite={canWrite} session={rid} onDone={() => setAdding("")} onError={onError} />}
      <Section title={`Decisions (${decisions.length})`} testid="session-decisions" empty="None recorded in this session.">
        {decisions.map((d) => (
          <Row key={d.rid} rid={d.rid} onClick={() => open("decision", d.rid)} title={d.title} meta="" status={d.status} />
        ))}
      </Section>
      <Section title={`Commitments (${commitments.length})`} testid="session-commitments" empty="None recorded in this session.">
        {commitments.map((c) => (
          <Row key={c.rid} rid={c.rid} onClick={() => open("commitment", c.rid)} title={c.title} meta={c.assignee ? who(c.assignee) : "unassigned"} status={c.status} />
        ))}
      </Section>
      <h4>References</h4>
      <Refs refs={x.refs} open={open} />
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
  if (!q.data) return <Loading what="decision" />;
  const d = q.data;
  const act = (f: Promise<unknown>) => void f.then(() => setNote("")).catch((e) => explain(e, onError, onInfo));
  const link = (kind: "session" | "decision", target: string, text: string, testid?: string) => (
    <a href={paths[kind](wref, target)} onClick={(e) => (e.preventDefault(), open(kind, target))} data-testid={testid}>
      {text}
    </a>
  );
  const items: MetadataItem[] = [
    { label: "Proposed", value: `${when(d.createdAt)} by ${who(d.createdBy)}` },
    ...(d.decidedAt ? [{ label: d.status === "rejected" ? "Rejected" : "Accepted", value: `${when(d.decidedAt)} by ${who(d.decidedBy)}${d.decisionNote ? ` — “${d.decisionNote}”` : ""}` }] : []),
    ...(d.owner ? [{ label: "Owner", value: who(d.owner) }] : []),
    ...(d.sessionRid ? [{ label: "Session", value: link("session", d.sessionRid, "open session") }] : []),
    ...(d.supersededBy ? [{ label: "Superseded by", value: link("decision", d.supersededBy, "the newer decision", "superseded-by") }] : []),
    ...(d.supersedes ? [{ label: "Supersedes", value: link("decision", d.supersedes, "the earlier decision") }] : []),
  ];
  return (
    <div className="collab-space-stack" data-testid="decision-detail" data-rid={d.rid} data-status={d.status} data-revision={d.revision}>
      <RecordHead title={d.title} status={d.status} />
      {d.statement && <p className="collab-space-statement">{d.statement}</p>}
      <MetadataList items={items} />
      {canWrite && d.status === "proposed" && (
        <div className="collab-space-stack" data-testid="decide">
          <TextField id="decision-note" label="Decision note" hint="Why, optional" value={note} onChange={setNote} />
          <div className="collab-space-row">
            <Button variant="primary" label="Accept decision" onClick={() => act(accept({ rid, baseRevision: d.revision, ...(note ? { note } : {}) }))} />
            <Button label="Reject" onClick={() => act(reject({ rid, baseRevision: d.revision, ...(note ? { note } : {}) }))} />
          </div>
        </div>
      )}
      {canWrite && d.status === "accepted" && (
        <div className="collab-space-row">
          <Select
            id="decision-superseded-by"
            label="Superseded by"
            value={by}
            onChange={setBy}
            options={[{ value: "", label: "Choose an accepted decision…" }, ...(accepted.data?.items ?? []).filter((x) => x.rid !== d.rid).map((x) => ({ value: x.rid, label: x.title }))]}
          />
          <Button label="Supersede" disabled={!by} onClick={() => void supersede({ rid, baseRevision: d.revision, by }).catch((e) => explain(e, onError, onInfo))} />
          <Button label="Add commitment" attrs={{ "aria-expanded": follow ? "true" : "false" }} onClick={() => setFollow((v) => !v)} />
        </div>
      )}
      {follow && <CommitmentForm id="commitment-decision" workspace={workspace} canWrite={canWrite} decision={{ rid: d.rid, title: d.title }} session={d.sessionRid ?? undefined} onDone={() => setFollow(false)} onError={onError} />}
      {d.origin && <OriginPanel rid={d.rid} origin={d.origin as any} onError={(e) => explain(e, onError, onInfo)} />}
      <h4>Evidence</h4>
      <Refs refs={d.refs} open={open} />
      <Consumers rid={d.rid} />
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
  if (!q.data) return <Loading what="commitment" />;
  const c = q.data;
  const items: MetadataItem[] = [
    { label: "Assignee", value: <span data-testid="assignee">{c.assignee ? who(c.assignee) : "unassigned"}</span> },
    { label: "Due", value: c.dueDate ?? null },
    { label: "Status set", value: `${when(c.statusChangedAt)} by ${who(c.statusChangedBy)}${c.statusNote ? ` — “${c.statusNote}”` : ""}` },
    { label: "Created", value: `${when(c.createdAt)} by ${who(c.createdBy)}` },
    ...(c.sessionRid
      ? [
          {
            label: "Session",
            value: (
              <a href={paths.session(wref, c.sessionRid)} onClick={(e) => (e.preventDefault(), open("session", c.sessionRid!))}>
                open session
              </a>
            ),
          },
        ]
      : []),
  ];
  const assignees = [{ value: "", label: "Unassigned" }, ...people.map((x) => ({ value: x.id, label: who(x) })), ...(c.assignee && !people.some((x) => x.id === c.assignee!.id) ? [{ value: c.assignee.id, label: `${who(c.assignee)} (no longer has access)` }] : [])];
  return (
    <div className="collab-space-stack" data-testid="commitment-detail" data-rid={c.rid} data-status={c.status} data-revision={c.revision}>
      <RecordHead title={c.title} status={c.status} />
      {c.description && <p>{c.description}</p>}
      <MetadataList items={items} />
      {canWrite && (
        <div className="collab-space-stack" data-testid="commitment-actions">
          <div className="collab-space-row">
            <Select
              id="commitment-move"
              label="Move to status"
              value=""
              onChange={(v) =>
                v &&
                void setStatus({ rid, baseRevision: c.revision, status: v as "open", ...(note ? { note } : {}) })
                  .then(() => setNote(""))
                  .catch((err) => explain(err, onError, onInfo))
              }
              options={[{ value: "", label: "Move to…" }, ...allowed.map((s) => ({ value: s, label: label(s) }))]}
            />
            <TextField id="commitment-status-note" label="Status note" hint="Optional" value={note} onChange={setNote} />
          </div>
          <div className="collab-space-row">
            <Select id="commitment-reassign" label="Reassign" value={c.assignee?.id ?? ""} onChange={(v) => void assign({ rid, baseRevision: c.revision, assignee: v || null }).catch((err) => explain(err, onError, onInfo))} options={assignees} />
            <TextField id="commitment-due" label="Change due date" type={DATE} value={c.dueDate ?? ""} onChange={(v) => void update({ rid, baseRevision: c.revision, dueDate: v || null }).catch((err) => explain(err, onError, onInfo))} />
          </div>
        </div>
      )}
      <h4>References</h4>
      <Refs refs={c.refs} open={open} />
      <History rid={rid} />
    </div>
  );
}

/** Keeps the panel's open state and tab per workspace across reloads (this browser tab only). */
/**
 * Whether the Work panel is open, and on which tab, per workspace and browser tab. Keyed by the workspace's rid, not
 * the address it was reached by: a link by rid and the panel's own links by slug are the same workspace. Until the
 * workspace is known (rid ""), nothing is read or stored.
 */
export function useWorkPanelState(workspaceRid: string, detail: Detail) {
  const key = workspaceRid ? `work:${workspaceRid}` : null;
  const stored = (k: string | null) => {
    try {
      return k ? (JSON.parse(sessionStorage.getItem(k) ?? "") as { open: boolean; tab: WorkTab }) : null;
    } catch {
      return null;
    }
  };
  const [state, setState] = useState<{ open: boolean; tab: WorkTab }>(() => stored(key) ?? { open: false, tab: "overview" });
  const [loaded, setLoaded] = useState<string | null>(key);
  useEffect(() => {
    if (!key || loaded === key) return;
    const s = stored(key);
    if (s) setState(detail ? { ...s, open: true } : s);
    setLoaded(key);
  }, [key]);
  useEffect(() => {
    if (detail && !state.open) setState((s) => ({ ...s, open: true }));
  }, [detail?.rid]);
  useEffect(() => {
    if (key && loaded === key) sessionStorage.setItem(key, JSON.stringify(state));
  }, [key, loaded, state]);
  // Stored at once, not after the next commit: choosing a tab from a record's address navigates, and a change of
  // address (a rid link to the slug the panel uses) mounts the workspace view afresh, which reads what is stored.
  type S = { open: boolean; tab: WorkTab };
  const set = (next: S | ((s: S) => S)) => {
    const value = typeof next === "function" ? next(state) : next;
    if (key) sessionStorage.setItem(key, JSON.stringify(value));
    setState(value);
  };
  return [state, set] as const;
}
