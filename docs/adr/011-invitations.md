# ADR 011: Invitations are single-use, expiring offers; acceptance creates the grant

Status: accepted (Slice 2)

## Context
Owners need to invite people without knowing a principal id in advance. An invitation must be bound to a
workspace, optionally to an intended identity, an access level, an expiry and a secure token, and be accepted
once. It must never be a substitute for authorization. Email may be used only if a verified integration
exists.

## Decision
- An invitation is a record in `invitations`:
  - `rid`, `workspaceRid`, `role` (viewer or editor; never owner)
  - `intendedFor?`, a principal id; principals carry no email (ADR 007)
  - `createdBy`, `expiresAt` (default 7 days, at most 30)
  - `status` pending, accepted or revoked; `acceptedBy` and `grantId`
- **The token** is 32 random bytes from `ctx.crypto.token`, returned once by `sharing:invite`. Only its SHA-256
  is stored (`tokenHash`, unique). It is never listed, exported or put in history; the tests assert this.
- The link is `/invite#<token>`. The token sits in the fragment, so it is not sent in requests for the page, is
  not in server access logs and is not in `Referer`. After accepting, the client removes it from the address bar.
- **Accepting** (`sharing:acceptInvitation`) needs a signed-in principal. In one transaction it:
  - checks that the invitation is pending, unexpired, for this principal (if intended), and that the
    inviter still has owner access (`inviter_lost_access`)
  - creates a grant (`via: "invitation"`, `invitationRid`)
  - marks the invitation accepted
  - records `invitation.accepted` and `grant.created`
- Two simultaneous accepts: one commits; the other is refused (FeltDB's read fence; domain test).
- Accepting never lowers access. If the principal already has at least the offered access, nothing changes and
  the link stays unused (`already_has_access`).
- After acceptance the **grant** is the authorization: revoking or changing it acts at once, and the link is spent.
- Only people issue invitations (agents are refused). Only owners issue, list or revoke them.
- `sharing:inspectInvitation` shows what an invitation offers before accepting it: workspace, role, inviter,
  expiry, whether it is usable, and why not.
- **Email: not implemented.** No verified mail integration exists in this deployment. FeltKit's account email
  delivery is not configured, and principals have no email address to bind to. The owner copies the link.
  Sending invitations by email is a separate dependency: a verified mail integration plus an identity that
  carries a verified address.

## Consequences
- The existing access-request flow is unchanged. Invitations, requests and direct grants all end as grants,
  and `via` shows which way each was granted.
- Participants (`sharing:participants`) show the owner and active grants with role, `via`, since and until.
  `sharing:changeRole` records `grant.changed`.
