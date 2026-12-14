/** Slack and Jira (feltkit/integrations.ts): send the selection to a channel, make and import issues. */
import { useState } from "react";
import { useQueryState } from "@feltdb/feltkit/react";
import { Button, Dialog, Select, TextField } from "@stack-ui/react";
import { api } from "../../feltkit/_generated/api";
import { useActionCall } from "../useCall";
import type { Obj } from "../canvas/types";

export type Issue = { key: string; url: string; title: string; status: string; assignee: string };

/** The issue a card was imported from or filed as, read back from its link. */
export const issueKeyOf = (link: unknown): string | null => (typeof link === "string" ? (/\/browse\/([A-Z][A-Z0-9_]*-\d+)$/.exec(link)?.[1] ?? null) : null);

export function ConnectDialog({ workspaceRid, selected, onFiled, onImport, onRefresh, onClose, onError }: {
  workspaceRid: string;
  selected: Obj[];
  /** An issue was created from an item: link the item to it. */
  onFiled: (rid: string, issue: Issue) => void;
  onImport: (issue: Issue) => void;
  onRefresh: (rid: string, issue: Issue) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const status = useQueryState(api.integrations.status, {});
  const share = useActionCall(api.integrations.shareToSlack);
  const create = useActionCall(api.integrations.jiraCreate);
  const read = useActionCall(api.integrations.jiraIssue);
  const channels = status.data?.slack ?? [];
  const projects = status.data?.jira ?? [];
  const [channel, setChannel] = useState("");
  const [project, setProject] = useState("");
  const [note, setNote] = useState("");
  const [key, setKey] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const one = selected.length === 1 ? selected[0]! : null;
  const linked = one ? issueKeyOf(one.content.link) : null;
  const target = channel || channels[0] || "";
  const into = project || projects[0] || "";
  const items = `${selected.length} item${selected.length === 1 ? "" : "s"}`;
  return (
    <Dialog id="connect" open title="Slack and Jira" onClose={onClose} actions={<Button variant="ghost" label="Close" onClick={onClose} />}>
      {done && <p data-testid="connect-done">{done}</p>}
      <h3>Slack</h3>
      {!status.data ? (
        <p className="collab-space-muted">Checking what is configured…</p>
      ) : !channels.length ? (
        <p className="collab-space-muted">Not configured here. The operator sets a Slack bot token and the allowed channels.</p>
      ) : (
        <>
          <Select id="slack-channel" label="Channel" value={target} options={channels.map((c) => ({ value: c, label: c }))} onChange={setChannel} />
          <TextField id="slack-note" label="Message (optional)" value={note} onChange={setNote} maxlength={1000} />
          <Button
            label={selected.length ? `Send ${items} to Slack` : "Select items to send"}
            disabled={!selected.length || share.running}
            busy={share.running}
            onClick={() => void share.run({ ref: workspaceRid, channel: target, objects: selected.map((o) => o.rid), origin: location.origin, ...(note.trim() ? { note: note.trim() } : {}) }).then((r) => setDone(`Sent ${r.posted} to ${target}.`)).catch(onError)}
          />
        </>
      )}
      <h3>Jira</h3>
      {!status.data ? null : !projects.length ? (
        <p className="collab-space-muted">Not configured here. The operator sets the Jira address, a credential and the allowed projects.</p>
      ) : (
        <>
          <Select id="jira-project" label="Project" value={into} options={projects.map((p) => ({ value: p, label: p }))} onChange={setProject} />
          <div className="collab-space-row">
            <Button label="Create issue from the selected item" busy={create.running} disabled={!one || Boolean(linked) || create.running} onClick={() => void create.run({ ref: workspaceRid, object: one!.rid, project: into, origin: location.origin }).then((issue) => (onFiled(one!.rid, issue), setDone(`Created ${issue.key}.`))).catch(onError)} />
            {linked && <Button label={`Refresh ${linked} from Jira`} busy={read.running} onClick={() => void read.run({ ref: workspaceRid, key: linked }).then((issue) => (onRefresh(one!.rid, issue), setDone(`Refreshed ${issue.key}.`))).catch(onError)} />}
          </div>
          <TextField id="jira-key" label="Issue to import (for example ABC-123)" value={key} onChange={setKey} />
          <Button label="Import issue" busy={read.running} disabled={!key.trim() || read.running} onClick={() => void read.run({ ref: workspaceRid, key: key.trim() }).then((issue) => (onImport(issue), setKey(""), setDone(`Imported ${issue.key}.`))).catch(onError)} />
        </>
      )}
    </Dialog>
  );
}
