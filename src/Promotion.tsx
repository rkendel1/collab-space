/**
 * Cross-product promotion in the Work panel (ADR 018). A promoted decision is Collab Space's own decision record
 * carrying a reference to a resource another product owns (today: a Meetings decision). Nothing here talks to that
 * product: every read of the source is a Collab Space action that reads it server-side, as Collab Space's own
 * principal there, and the browser shows what that read returned and when. No status is inferred or cached here.
 */
import { useState } from "react";
import { useQueryState } from "@feltdb/feltkit/react";
import { useActionCall } from "./useCall";
import { Alert, Button, Checkbox, Dialog, FieldGroup, Form, FreshnessLabel, MetadataList, ResourceIdentity, Select, StatusIndicator, TextField, type MetadataItem } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { describeError } from "./util";
import { readProvenance } from "../shared/crossproduct";

type Actor = { id: string; type?: string; displayName?: string } | undefined | null;
const who = (a: Actor) => (a ? (a.displayName ?? a.id) + (a.type === "agent" ? " (agent)" : "") : "—");
const when = (t?: number | null) => (t ? new Date(t).toLocaleString() : "—");

const SOURCE_NAME: Record<string, string> = { meetings: "Meetings" };
/**
 * What the last read of the source found. "Unavailable" is not "inaccessible": one is the network, one is a refusal.
 * Label-only StatusIndicators, as for the lifecycle states (Work.tsx): stack-ui 0.11.0 maps no Collab Space fields.
 * The tones are proposed to stack-ui as collab.source.standing and collab.consumer.state (docs/STACK-UI.md).
 */
const STANDING: Record<string, { label: string; detail: string }> = {
  current: { label: "Source unchanged", detail: "The source still says what it said when this was promoted." },
  changed: { label: "Source changed", detail: "The source record differs from the revision promoted here. This decision did not change." },
  retired: { label: "No longer listed by the source", detail: "The source answered but no longer lists this resource (it may be removed, or hidden from Collab Space)." },
  inaccessible: { label: "Source refused", detail: "The source refused Collab Space's read. Its own authorization decides; nothing here overrides it." },
  unavailable: { label: "Source unavailable", detail: "The source did not answer. The last known reference is kept; nothing is assumed." },
};

type Origin = {
  source: string;
  reference: { application: { id: string; version: string }; resource: { type: string; id: string; within?: string }; capability: { name: string; version: number }; revision: { native: unknown; observed: string }; owner: { id: string | null; name: string; kind: string }; sourceCreatedAt?: number; access: { decidedBy: string; readAs?: string; requirement: string } };
  sourceStatus: string;
  evidence: { kind: string; id: string; sha256?: string; by?: string; at?: number }[];
  promotedBy: Actor;
  promotedAt: number;
  readAs: { provenance?: "provider-reported" | "not-reported" | "receipt-unreadable"; principalId?: string; principalType?: string; decisionId?: string; authorizer?: string; grantRef?: string; via?: "integration" | "capability"; provider?: { applicationId: string; requestId: string }; outboundId?: string };
  lastCheck?: { at: number; by: Actor; standing: string; sourceStatus?: string; error?: { code: string; message: string } };
};

/** The provenance of a promoted decision: whose resource it refers to, read as whom, and what the source says now. */
export function OriginPanel({ rid, origin, onError }: { rid: string; origin: Origin; onError: (e: unknown) => void }) {
  const check = useActionCall(api.promotions.checkSource);
  const ref = origin.reference;
  const name = SOURCE_NAME[origin.source] ?? ref.application.id;
  const last = origin.lastCheck;
  const s = last ? STANDING[last.standing] : undefined;
  // Three states, never merged: what the source reported, that it reported nothing, and a record from before receipts.
  const provenance = readProvenance(origin.readAs);
  const provenanceText =
    provenance.state === "known"
      ? `“${provenance.principalId}”${provenance.principalType ? ` (${provenance.principalType})` : ""}, authorized by ${provenance.authorizer} (decision ${provenance.decisionId}${provenance.grantRef ? `, grant ${provenance.grantRef}` : ""})${provenance.synthesized ? "; authenticated, no policy decided" : ""}`
      : provenance.state === "unknown"
        ? `Unknown: ${provenance.why}. Nothing is assumed.`
        : `Not recorded: promoted before ${name}'s receipts were kept (recorded then: ${provenance.recorded}).`;
  const items: MetadataItem[] = [
    { label: "Owned by", value: `${name} (${ref.application.id}@${ref.application.version}), not this workspace` },
    { label: "Source resource", value: <ResourceIdentity kind={ref.resource.type} id={ref.resource.id} length={ref.resource.id.length} /> },
    ...(ref.resource.within ? [{ label: "Meeting", value: <code>{ref.resource.within}</code> }] : []),
    { label: "Made in the source by", value: `${ref.owner.name} (${ref.owner.kind})` },
    { label: "Status in the source when promoted", value: origin.sourceStatus },
    { label: "Read through", value: `${ref.capability.name}@${ref.capability.version}, through the operator's capability binding${origin.readAs.outboundId ? ` (outbound ${origin.readAs.outboundId})` : ""}` },
    { label: `Read as (says ${name})`, value: <span data-testid="read-provenance" data-state={provenance.state}>{provenanceText}</span> },
    { label: "Observed revision", value: <code title={ref.revision.observed}>{ref.revision.observed.slice(0, 19)}…</code> },
    { label: "Promoted", value: `${when(origin.promotedAt)} by ${who(origin.promotedBy)}` },
    { label: "Access to the source", value: ref.access.requirement },
  ];
  return (
    <section className="collab-space-reference" data-testid="decision-origin" data-source={origin.source} data-resource={ref.resource.id} aria-label={`Reference to a ${name} decision`}>
      <h4>Promoted from {name}</h4>
      <p className="collab-space-hint">This workspace holds a reference to a decision {name} owns, and the evidence chosen at promotion. Accepting or rejecting it here changes nothing in {name}, and grants no access to it.</p>
      <MetadataList items={items} />
      <div className="collab-space-row" data-testid="source-check" data-standing={last?.standing ?? "unchecked"}>
        {s ? <StatusIndicator label={s.label} /> : <StatusIndicator label="Not re-read since promotion" />}
        {last && <FreshnessLabel freshness="cached" asOf={last.at} source={`read by ${who(last.by)}`} />}
        <Button label={check.running ? `Reading ${name}…` : `Read ${name} again`} disabled={check.running} onClick={() => void check.run({ rid }).catch(onError)} />
      </div>
      {s && <p className="collab-space-hint" data-testid="source-check-detail">{last?.error ? `${s.detail} ${last.error.code}: ${last.error.message}` : s.detail}</p>}
      {last?.sourceStatus && <p className="collab-space-hint" data-testid="source-status-now">{name} now says: {last.sourceStatus}.</p>}
      {origin.evidence.length > 0 && (
        <>
          <h5>Evidence from {name}</h5>
          <ul className="collab-space-list" data-testid="origin-evidence">
            {origin.evidence.map((e) => (
              <li key={e.id}>
                <StatusIndicator label={e.kind} /> <code>{e.id}</code>
                {e.by ? ` by ${e.by}` : ""}
                {e.sha256 ? <> · <code title={e.sha256}>{e.sha256.slice(0, 15)}…</code></> : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Who said they rest on this decision, and whether what they read is still what it is. Their resources are theirs. */
export function Consumers({ rid }: { rid: string }) {
  const q = useQueryState(api.promotions.consumers, { rid });
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <section data-testid="decision-consumers">
      <h4>Used by other products ({list.length})</h4>
      <p className="collab-space-hint">As each product reported it. Their resources stay theirs; a stale entry read an earlier revision or status.</p>
      <ul className="collab-space-list">
        {list.map((c) => (
          <li key={`${c.principal.id}|${c.resource.type}|${c.resource.id}`} data-testid="consumer" data-stale={c.stale ? "true" : "false"}>
            <strong>
              {c.application.id}@{c.application.version}
            </strong>{" "}
            {c.resource.label ? `“${c.resource.label}”` : ""} <ResourceIdentity kind={c.resource.type} id={c.resource.id} length={c.resource.id.length} /> — as {who(c.principal)}, read revision {c.observedRevision} ({c.observedStatus}){c.processing ? `, ${c.processing}` : ""}, last {when(c.lastAt)}{" "}
            {c.stale ? <StatusIndicator label="Stale: the decision moved since this product read it" /> : <StatusIndicator label="Current" />}
          </li>
        ))}
      </ul>
    </section>
  );
}

type Preview = { application: { id: string; version: string }; meeting: { code: string; title: string }; decisions: { id: string; text: string; status: string; madeBy: string; at: number; promoted?: string }[]; evidence: { kind: string; id: string; by?: string; caption?: string }[] };

/** Choose a decision from a meeting in Meetings and bring it in as a proposal, with the evidence the person picks. */
export function PromoteDialog({ workspaceRid, onClose, onDone }: { workspaceRid: string; onClose: () => void; onDone: (rid: string) => void }) {
  const preview = useActionCall(api.promotions.preview);
  const promote = useActionCall(api.promotions.promote);
  const [meeting, setMeeting] = useState("");
  const [read, setRead] = useState<Preview | null>(null);
  const [decision, setDecision] = useState("");
  const [evidence, setEvidence] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const load = () => {
    setProblem(null);
    setRead(null);
    void preview
      .run({ ref: workspaceRid, source: "meetings", meeting: meeting.trim() })
      .then((v) => setRead(v as Preview))
      .catch((e) => setProblem(describeError(e)));
  };
  const submit = () => {
    if (!read || !decision) return;
    setProblem(null);
    void promote
      .run({ ref: workspaceRid, source: "meetings", meeting: read.meeting.code, decision, evidence })
      .then((v) => onDone(v.decision.rid))
      .catch((e) => setProblem(describeError(e)));
  };
  const open = read?.decisions.filter((d) => !d.promoted) ?? [];
  return (
    <Dialog id="promote" open title="Promote a decision from Meetings" description="Collab Space reads the meeting in Meetings as its own registered principal; Meetings decides what it may see. The decision arrives here as a proposal, whatever its status there." onClose={onClose}>
      {!read ? (
        <Form label="Read a meeting" submitLabel={preview.running ? "Reading…" : "Read meeting"} busy={preview.running} onSubmit={load} actions={<Button variant="ghost" label="Cancel" onClick={onClose} />}>
          <TextField id="promote-meeting" label="Meeting code" hint="As Meetings shows it, e.g. abc-defg-hij" value={meeting} onChange={setMeeting} required />
          {problem && <Alert tone="critical" title="Meetings did not give the meeting">{problem}</Alert>}
        </Form>
      ) : (
        <Form label="Promote" submitLabel={promote.running ? "Promoting…" : "Promote as proposal"} busy={promote.running} onSubmit={submit} actions={<Button variant="ghost" label="Back" onClick={() => setRead(null)} />}>
          <MetadataList attrs={{ "data-testid": "promote-source" }} items={[{ label: "Source", value: `${read.application.id}@${read.application.version}` }, { label: "Meeting", value: `${read.meeting.title} (${read.meeting.code})` }]} />
          <Select
            id="promote-decision"
            label="Decision"
            required
            value={decision}
            onChange={setDecision}
            options={[{ value: "", label: open.length ? "Choose a decision…" : "Every decision here is already promoted" }, ...open.map((d) => ({ value: d.id, label: `${d.text} — ${d.status} in Meetings, by ${d.madeBy}` }))]}
          />
          {read.evidence.length > 0 && (
            <FieldGroup id="promote-evidence" legend="Evidence to carry" hint="References to records in Meetings, chosen by you; nothing is copied from them.">
              {read.evidence.map((e) => (
                <Checkbox key={e.id} id={`promote-evidence-${e.id}`} label={`${e.kind}: ${e.caption ?? e.id}`} checked={evidence.includes(e.id)} onChange={(on) => setEvidence((x) => (on ? [...x, e.id] : x.filter((y) => y !== e.id)))} />
              ))}
            </FieldGroup>
          )}
          {problem && <Alert tone="critical" title="Not promoted">{problem}</Alert>}
        </Form>
      )}
    </Dialog>
  );
}
