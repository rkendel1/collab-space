/** Asking the model (feltkit/ai.ts). It proposes; the canvas writes are this person's, and can be undone. */
import { useEffect, useState } from "react";
import { Button, Dialog, TextField } from "@stack-ui/react";
import { api } from "../../feltkit/_generated/api";
import { useActionCall } from "../useCall";

export type Group = { title: string; objects: string[] };

export function AssistDialog({ workspaceRid, canvasRid, selection, onNotes, onSummary, onGroups, onClose, onError }: {
  workspaceRid: string;
  canvasRid: string;
  selection: string[];
  onNotes: (notes: string[]) => void;
  onSummary: (text: string) => void;
  onGroups: (groups: Group[]) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const status = useActionCall(api.ai.status);
  const ideas = useActionCall(api.ai.ideas);
  const summary = useActionCall(api.ai.summary);
  const cluster = useActionCall(api.ai.cluster);
  const [model, setModel] = useState<{ ready: boolean; model: string } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [text, setText] = useState<string | null>(null);
  const run = status.run;
  useEffect(() => {
    void run({}).then(setModel).catch(onError);
  }, [run, onError]);
  const busy = ideas.running || summary.running || cluster.running;
  const scope = { ref: workspaceRid, canvas: canvasRid, ...(selection.length ? { objects: selection } : {}) };
  const off = busy || !model?.ready;
  return (
    <Dialog
      id="assist"
      open
      title="AI"
      description={`${selection.length ? `Works on the ${selection.length} selected item${selection.length === 1 ? "" : "s"}` : "Works on this canvas"}. Their text is sent to the model provider this installation is configured with.`}
      onClose={onClose}
      actions={<Button variant="ghost" label="Close" onClick={onClose} />}
    >
      {model && !model.ready && <p data-testid="assist-unconfigured">No model is configured here. The operator sets one with: feltkit model set</p>}
      <TextField id="assist-prompt" label="What should the notes be about?" multiline rows={3} value={prompt} onChange={setPrompt} maxlength={2000} />
      <div className="collab-space-row">
        <Button variant="primary" label="Suggest notes" busy={ideas.running} disabled={off || !prompt.trim()} onClick={() => void ideas.run({ ...scope, prompt: prompt.trim() }).then((r) => (onNotes(r.notes), onClose())).catch(onError)} />
        <Button label="Summarize" busy={summary.running} disabled={off} onClick={() => void summary.run(scope).then((r) => setText(r.text)).catch(onError)} />
        <Button label="Group by theme" busy={cluster.running} disabled={off} onClick={() => void cluster.run(scope).then((r) => (onGroups(r.groups), onClose())).catch(onError)} />
      </div>
      {text !== null && (
        <>
          <p className="collab-space-comment" data-testid="assist-summary">{text}</p>
          <Button label="Add summary to canvas" onClick={() => (onSummary(text), onClose())} />
        </>
      )}
    </Dialog>
  );
}
