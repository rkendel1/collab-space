/**
 * /invite#<token>: what an invitation offers, and accepting it. The token travels in the fragment, so it never
 * reaches server logs or Referer headers; the client sends it only to inspectInvitation and acceptInvitation.
 * Accepting creates a grant; the link itself is never an authorization and works once.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { Alert, Button, Loading, PageHeader } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { navigate } from "./util";

const REASONS: Record<string, string> = {
  already_used: "This invitation was already used. Ask the owner for a new one.",
  revoked: "The owner revoked this invitation.",
  expired: "This invitation has expired. Ask the owner for a new one.",
  wrong_identity: "This invitation is for someone else. Sign in as the person it was sent to.",
  workspace_gone: "The workspace no longer exists.",
  inviter_lost_access: "Whoever sent this invitation can no longer share the workspace.",
  unknown_invitation: "This invitation link is not valid.",
};

export function Invite({ signedIn, onError }: { signedIn: boolean; onError: (e: unknown) => void }) {
  const [token, setToken] = useState(() => location.hash.slice(1));
  // Another invitation opened in the same tab changes only the fragment.
  useEffect(() => {
    const on = () => setToken(location.hash.slice(1));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const info = useQueryState(api.sharing.inspectInvitation, signedIn && token.length >= 16 ? { token } : "skip");
  const accept = useMutation(api.sharing.acceptInvitation);
  const [busy, setBusy] = useState(false);

  if (token.length < 16) return <Box title="No invitation here">This address carries no invitation token.</Box>;
  if (!signedIn) return <Box title="You have been invited">Sign in (top right) to see the invitation and accept it. The invitation is for a signed-in person; the link alone grants nothing.</Box>;
  if (info.error) {
    const reason = (info.error.details as { reason?: string } | undefined)?.reason;
    return <Box title="This invitation cannot be used">{REASONS[reason ?? ""] ?? info.error.message}</Box>;
  }
  if (!info.data) return <Loading what="invitation" />;
  const i = info.data;
  const enough = i.yourLevel === "admin" || i.yourLevel === "write" || (i.yourLevel === "read" && i.role === "viewer");
  return (
    <div className="collab-space-narrow" data-testid="invitation">
      <PageHeader
        title={i.workspace.name}
        description={`${i.invitedBy.displayName ?? i.invitedBy.id} invited you to ${i.role === "editor" ? "edit" : "view"} this workspace.`}
        meta={`Expires ${new Date(i.expiresAt).toLocaleString()}.`}
      />
      {!i.usable && (
        <Alert tone="attention" attrs={{ "data-testid": "invitation-state" }}>
          {REASONS[i.reason ?? ""] ?? i.reason}
        </Alert>
      )}
      {i.usable && enough && (
        <Alert tone="info" attrs={{ "data-testid": "invitation-state" }}>
          You already have this access.
        </Alert>
      )}
      <div className="collab-space-row">
        {enough ? (
          <Button variant="primary" label="Open the workspace" onClick={() => (history.replaceState(null, "", "/invite"), navigate(i.workspace.path))} />
        ) : (
          i.usable && (
            <Button
              variant="primary"
              label="Accept invitation"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await accept({ token });
                  history.replaceState(null, "", "/invite"); // the token is spent; keep it out of history
                  navigate(r.path);
                } catch (e) {
                  onError(e);
                  setBusy(false);
                }
              }}
            />
          )
        )}
      </div>
    </div>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="collab-space-narrow" data-testid="invitation">
      <PageHeader title={title} />
      <p className="collab-space-muted" data-testid="invitation-state">
        {children}
      </p>
    </div>
  );
}
