import { useState } from "react";
import { Button, Dialog, TextField } from "@stack-ui/react";
import type { ObjectType } from "../../shared/model";
import { mergeContent } from "../../shared/merge";
import { who, type Actor, type Box, type Obj } from "./types";

/** A content edit that could not be saved as is: stale (someone else changed it), deleted, or refused. */
export type ContentConflict = { rid: string; type: ObjectType; kind: "stale" | "deleted" | "failed"; base: Record<string, any>; mine: Record<string, any>; theirs?: Obj; by?: Actor; geometry: Box; baseRevision: number; message?: string };
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A content edit that could not be saved as it was. Nothing is discarded unless the user says so.
 *  - stale:   someone saved a different version first. Compare; use theirs, keep mine, merge (text only, when
 *             the three-way merge is clean), or reconcile by hand. Whatever is chosen is saved on top of
 *             their revision, so it is checked again.
 *  - deleted: the object is gone. Copy the text, or put it back as a new object.
 *  - failed:  any other refusal (access, validation). Copy the text, or try again.
 */
export function ConflictDialog({ c, onUseTheirs, onSave, onRecreate, onRetry }: { c: ContentConflict; onUseTheirs: () => void; onSave: (content: Record<string, any>) => void; onRecreate: () => void; onRetry: () => void }) {
  const fields: readonly string[] = c.type === "card" ? ["title", "body"] : c.type === "frame" ? ["title"] : ["text"];
  const merged = c.theirs ? mergeContent(c.type, c.base, c.mine, c.theirs.content) : null;
  // "Keep my version": what I changed (relative to what I started from), on top of the saved version.
  const keepMine = c.theirs ? { ...c.theirs.content, ...Object.fromEntries(Object.entries(c.mine).filter(([k, v]) => !same(v, c.base[k]))) } : c.mine;
  const [manual, setManual] = useState<Record<string, any> | null>(null);
  const textOf = (content: Record<string, any>) => fields.map((f) => content[f] ?? "").join("\n\n");
  const copy = () => void navigator.clipboard?.writeText(textOf(c.mine)).catch(() => {});
  const thing = c.type === "draw" ? "drawing" : c.type;
  const pre = (f: string, value: unknown, diff: boolean) => (
    <pre key={f} className={diff ? "collab-space-compare__diff" : undefined}>
      {(value as string) || "—"}
    </pre>
  );
  const title =
    c.kind === "stale" && c.theirs ? `${who(c.by)} changed this ${thing} while you were editing` : c.kind === "deleted" ? `This ${thing} was deleted${c.by ? ` by ${who(c.by)}` : ""} while you were editing` : "Your change was not saved";
  const actions =
    c.kind === "stale" && c.theirs ? (
      manual ? (
        <>
          <Button variant="primary" label="Save reconciled version" onClick={() => onSave({ ...c.theirs!.content, ...manual })} />
          <Button variant="ghost" label="Back" onClick={() => setManual(null)} />
        </>
      ) : (
        <>
          <Button label="Use saved version" onClick={onUseTheirs} />
          <Button variant="primary" label="Keep my version" onClick={() => onSave(keepMine)} />
          {merged?.clean && <Button variant="primary" label="Use both combined" onClick={() => onSave(merged.content)} />}
          <Button label="Reconcile manually" onClick={() => setManual(Object.fromEntries(fields.map((f) => [f, merged?.clean ? (merged.content as any)[f] : c.mine[f]])))} />
        </>
      )
    ) : c.kind === "deleted" ? (
      <>
        <Button variant="primary" label={`Put it back as a new ${thing}`} onClick={onRecreate} />
        <Button label="Copy text" onClick={copy} />
        <Button variant="ghost" label="Discard my text" onClick={onUseTheirs} />
      </>
    ) : (
      <>
        <Button variant="primary" label="Try again" onClick={onRetry} />
        <Button label="Copy text" onClick={copy} />
        <Button variant="ghost" label="Discard" onClick={onUseTheirs} />
      </>
    );
  // No onClose: Esc does not dismiss it. Nothing is discarded unless one of the actions says so.
  return (
    <Dialog
      id="conflict-dialog"
      open
      role="alertdialog"
      title={title}
      className="collab-space-conflict"
      attrs={{ "data-testid": "conflict-dialog", "data-kind": c.kind }}
      description={
        c.kind === "stale" && c.theirs
          ? `Nothing was overwritten. Your version is kept here until you choose. Revision ${c.theirs.revision} is the one saved now.`
          : c.kind === "deleted"
            ? "Your text was not saved anywhere yet. It is here:"
            : c.message
      }
      actions={actions}
    >
      {c.kind === "stale" && c.theirs ? (
        <>
          {manual ? (
            <div className="collab-space-stack">
              {fields.map((f) => (
                <TextField key={f} id={`reconciled-${f}`} label={`Reconciled ${f}`} multiline rows={f === "title" ? 1 : 6} value={manual[f] ?? ""} onChange={(v) => setManual({ ...manual, [f]: v })} />
              ))}
            </div>
          ) : (
            <div className="collab-space-compare">
              <section data-testid="conflict-mine">
                <h3>Your version</h3>
                {fields.map((f) => pre(f, c.mine[f], !same(c.mine[f], c.theirs!.content[f])))}
              </section>
              <section data-testid="conflict-theirs">
                <h3>
                  Saved version <span className="collab-space-muted">by {who(c.by)}</span>
                </h3>
                {fields.map((f) => pre(f, c.theirs!.content[f], !same(c.mine[f], c.theirs!.content[f])))}
              </section>
              {merged?.clean && (
                <section data-testid="conflict-merged">
                  <h3>Both combined</h3>
                  {fields.map((f) => pre(f, (merged.content as any)[f], false))}
                </section>
              )}
            </div>
          )}
          {!merged?.clean && !manual && <p className="collab-space-muted">The two versions change the same lines, so they cannot be combined automatically.</p>}
        </>
      ) : (
        <div className="collab-space-compare">
          <section data-testid="conflict-mine">{fields.map((f) => pre(f, c.mine[f], false))}</section>
        </div>
      )}
    </Dialog>
  );
}
