/**
 * Presence, cursors, invitations and participant management (Slice 2), against the real FeltKit runtime:
 * real leases on a controlled clock, real FeltDB, real authorization. Nothing mocked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp, manualClock } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";

const scout = { id: "agent:scout", type: "agent" as const, roles: ["agent"], displayName: "Scout" };
const bob = { id: "bob", type: "user" as const, roles: ["member"], displayName: "Bob" };
const carol = { id: "carol", type: "user" as const, roles: ["member"], displayName: "Carol" };
type T = Awaited<ReturnType<typeof createTestApp>>;

async function refusal(p: Promise<unknown>): Promise<{ code: string; details: any }> {
  try {
    await p;
  } catch (e: any) {
    return { code: e.code, details: e.details };
  }
  throw new Error("expected the call to be refused");
}

async function shared(t: T) {
  const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Together" });
  const canvas = (await t.as("ada").query(api.canvases.list, { ref: ws.rid })).items[0]!;
  const lin = await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "editor" });
  const agent = await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: scout.id, role: "editor" });
  return { ws, canvas, linGrant: lin, agentGrant: agent };
}

/** Runs `fn` with Date.now moved forward by `ms` in this process (the app's own expiry checks read it). */
async function later<R>(ms: number, fn: () => Promise<R>): Promise<R> {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

/* ------------------------------------------------------------------ presence */

test("presence: people and agents appear together, typed; duplicate tabs are separate connections; nothing secret is exposed", async () => {
  const t = await createTestApp({ clock: manualClock() });
  try {
    const { ws, canvas } = await shared(t);
    const a1 = await t.as("ada").mutation(api.presence.join, { ref: ws.rid, connection: "tab-ada-1", canvas: canvas.rid });
    const a2 = await t.as("ada").mutation(api.presence.join, { ref: ws.rid, connection: "tab-ada-2", canvas: canvas.rid });
    await t.as("lin").mutation(api.presence.join, { ref: ws.rid, connection: "tab-lin-1" });
    await t.as(scout).mutation(api.presence.join, { ref: ws.rid, connection: "agent-scout-1", activity: "viewing" });
    assert.equal(a1.heartbeatMs, a1.ttlMs / 3);

    const { participants } = await t.as("lin").query(api.presence.list, { ref: ws.rid });
    const byConn = Object.fromEntries(participants.map((p) => [p.connection, p]));
    assert.deepEqual(Object.keys(byConn).sort(), ["agent-scout-1", "tab-ada-1", "tab-ada-2", "tab-lin-1"]);
    assert.deepEqual([byConn["tab-ada-1"]!.principalId, byConn["tab-ada-1"]!.type, byConn["tab-ada-1"]!.client, byConn["tab-ada-1"]!.displayName], ["ada", "user", "browser", "Ada Lovelace"]);
    assert.deepEqual([byConn["agent-scout-1"]!.type, byConn["agent-scout-1"]!.client, byConn["agent-scout-1"]!.displayName], ["agent", "agent", "Scout"], "an agent is a participant, shown as an agent");
    assert.equal(byConn["tab-ada-1"]!.color, byConn["tab-ada-2"]!.color, "one person, one colour across tabs");
    for (const p of participants) assert.deepEqual(Object.keys(p).sort(), ["activeAt", "activity", "canvasRid", "client", "color", "connection", "displayName", "expiresAt", "lastSeenAt", "lease", "objectRid", "principalId", "since", "type"], "no session reference or credential");

    // Joining again from the same tab replaces its presence (a reload), it does not duplicate it.
    const again = await t.as("ada").mutation(api.presence.join, { ref: ws.rid, connection: "tab-ada-1" });
    assert.notEqual(again.lease, a1.lease);
    assert.equal((await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants.filter((p) => p.principalId === "ada").length, 2);
    // A replaced lease cannot be renewed: that tab joins again.
    assert.equal((await refusal(t.as("ada").mutation(api.presence.heartbeat, { lease: a1.lease }))).details.reason, "presence_ended");
    // Someone else's lease is not yours to renew or end.
    assert.equal((await refusal(t.as("lin").mutation(api.presence.heartbeat, { lease: a2.lease }))).code, "NOT_FOUND");
    assert.deepEqual(await t.as("lin").mutation(api.presence.leave, { lease: a2.lease }), { ended: false });

    // An outsider cannot join or read presence.
    assert.equal((await refusal(t.as(bob).mutation(api.presence.join, { ref: ws.rid, connection: "tab-bob-1" }))).code, "FORBIDDEN");
    assert.equal((await refusal(t.as(bob).query(api.presence.list, { ref: ws.rid }))).code, "FORBIDDEN");
  } finally {
    await t.close();
  }
});

test("presence: a heartbeat keeps it and reports activity; without one it expires; joining again restores it; leaving ends it", async () => {
  const clock = manualClock();
  const t = await createTestApp({ clock });
  try {
    const { ws, canvas } = await shared(t);
    const note = await t.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 });
    const ada = await t.as("ada").mutation(api.presence.join, { ref: ws.rid, connection: "tab-ada-1", canvas: canvas.rid });
    const lin = await t.as("lin").mutation(api.presence.join, { ref: ws.rid, connection: "tab-lin-1", canvas: canvas.rid });
    const here = async () => (await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants.map((p) => p.principalId).sort();

    // 20 s: both renew; Lin is editing the note.
    await clock.advance(20_000);
    await t.as("ada").mutation(api.presence.heartbeat, { lease: ada.lease });
    await t.as("lin").mutation(api.presence.heartbeat, { lease: lin.lease, activity: "editing", object: note.rid });
    const linNow = (await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants.find((p) => p.principalId === "lin")!;
    assert.deepEqual([linNow.activity, linNow.objectRid, linNow.canvasRid], ["editing", note.rid, canvas.rid]);

    // Lin's connection drops after that heartbeat (Lin's lease runs to t=50 s). Ada keeps renewing.
    await clock.advance(15_000); // t=35 s
    await t.as("ada").mutation(api.presence.heartbeat, { lease: ada.lease, activity: "idle" });
    assert.deepEqual(await here(), ["ada", "lin"], "within the TTL Lin is still shown");
    await clock.advance(16_000); // t=51 s: 31 s since Lin's last heartbeat
    assert.deepEqual(await here(), ["ada"], "a disconnected participant disappears when the lease expires");
    assert.equal((await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants[0]!.activity, "idle");

    // Lin's network comes back: Lin's heartbeat says the presence ended; Lin joins again and is back.
    assert.equal((await refusal(t.as("lin").mutation(api.presence.heartbeat, { lease: lin.lease }))).details.reason, "presence_ended");
    await t.as("lin").mutation(api.presence.join, { ref: ws.rid, connection: "tab-lin-1", canvas: canvas.rid });
    assert.deepEqual(await here(), ["ada", "lin"], "reconnection restores presence");

    // Activity changes replace the previous one: selecting an object, then just viewing, clears the object.
    await t.as("ada").mutation(api.presence.heartbeat, { lease: ada.lease, activity: "selecting", object: note.rid });
    const sel = async () => (await t.as("lin").query(api.presence.list, { ref: ws.rid })).participants.find((p) => p.principalId === "ada")!;
    assert.deepEqual([(await sel()).activity, (await sel()).objectRid], ["selecting", note.rid]);
    await t.as("ada").mutation(api.presence.heartbeat, { lease: ada.lease, activity: "viewing" });
    assert.deepEqual([(await sel()).activity, (await sel()).objectRid], ["viewing", null], "no stale selection is left behind");

    // Leaving ends it at once.
    assert.deepEqual(await t.as("ada").mutation(api.presence.leave, { lease: ada.lease }), { ended: true });
    assert.deepEqual(await here(), ["lin"]);
  } finally {
    await t.close();
  }
});

test("presence: revoking access ends the participant's presence immediately; their next heartbeat is refused", async () => {
  const t = await createTestApp({ clock: manualClock() });
  try {
    const { ws, agentGrant } = await shared(t);
    const lease = await t.as(scout).mutation(api.presence.join, { ref: ws.rid, connection: "agent-scout-1" });
    assert.ok((await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants.some((p) => p.principalId === scout.id));
    await t.as("ada").mutation(api.sharing.revoke, { ref: ws.rid, grantId: agentGrant.grantId });
    assert.equal((await t.as("ada").query(api.presence.list, { ref: ws.rid })).participants.some((p) => p.principalId === scout.id), false);
    assert.equal((await refusal(t.as(scout).mutation(api.presence.heartbeat, { lease: lease.lease }))).code, "NOT_FOUND");
    assert.equal((await refusal(t.as(scout).mutation(api.presence.join, { ref: ws.rid, connection: "agent-scout-1" }))).code, "FORBIDDEN");
  } finally {
    await t.close();
  }
});

test("cursors: sending positions changes no workspace data: no history entry, no revision (FeltDB write cost: see the HTTP e2e journal test)", async () => {
  const t = await createTestApp({ clock: manualClock() });
  try {
    const { ws, canvas } = await shared(t);
    const note = await t.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 });
    const historyBefore = (await t.as("ada").query(api.workspaces.history, { ref: ws.rid, limit: 500 })).items.length;
    for (let i = 0; i < 50; i++) assert.deepEqual(await t.as("lin").mutation(api.presence.cursor, { ref: ws.rid, connection: "tab-lin-1", canvas: canvas.rid, x: i * 7, y: i * 3 }), { sent: true });
    assert.equal((await t.as("ada").query(api.workspaces.history, { ref: ws.rid, limit: 500 })).items.length, historyBefore, "cursor movement is not history");
    assert.equal((await t.as("ada").query(api.objects.get, { rid: note.rid })).revision, 1, "cursor movement creates no revision");
    // Only readers may send; coordinates are validated.
    assert.equal((await refusal(t.as(bob).mutation(api.presence.cursor, { ref: ws.rid, connection: "tab-bob-1", canvas: canvas.rid, x: 1, y: 1 }))).code, "FORBIDDEN");
    assert.equal((await refusal(t.as("lin").mutation(api.presence.cursor, { ref: ws.rid, connection: "tab-lin-1", canvas: canvas.rid, x: Number.MAX_VALUE, y: 1 }))).code, "INVALID_ARGUMENT");
  } finally {
    await t.close();
  }
});

/* ------------------------------------------------------------------ invitations */

test("invitations: a link grants its role once; the token is never stored or listed; acceptance is attributed", async () => {
  const t = await createTestApp();
  try {
    const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Invite" });
    const inv = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "editor", note: "for the launch" });
    assert.match(inv.token, /^[A-Za-z0-9_-]{43}$/, "256-bit token");
    assert.equal(inv.path, `/invite#${inv.token}`, "the token travels in the fragment");
    assert.equal(inv.invitation.state, "pending");

    const listed = await t.as("ada").query(api.sharing.invitationList, { ref: ws.rid });
    assert.equal(JSON.stringify(listed).includes(inv.token), false, "the token is not listed");
    assert.equal(JSON.stringify(listed).includes("tokenHash"), false);

    // Before accepting, Bob sees what it offers; Bob has no access yet.
    const seen = await t.as(bob).query(api.sharing.inspectInvitation, { token: inv.token });
    assert.deepEqual([seen.workspace.rid, seen.role, seen.usable, seen.yourLevel, seen.invitedBy.id], [ws.rid, "editor", true, "none", "ada"]);
    await assert.rejects(t.as(bob).query(api.workspaces.get, { ref: ws.rid }), { code: "FORBIDDEN" });

    const ok = await t.as(bob).mutation(api.sharing.acceptInvitation, { token: inv.token });
    assert.deepEqual([ok.status, ok.workspace, ok.role], ["accepted", ws.rid, "editor"]);
    // The grant is the authorization, not the token: Bob writes with Bob's own session.
    const canvas = (await t.as(bob).query(api.canvases.list, { ref: ws.rid })).items[0]!;
    await t.as(bob).mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "hi" } });

    const after = (await t.as("ada").query(api.sharing.invitationList, { ref: ws.rid })).items[0]!;
    assert.deepEqual([after.state, after.acceptedBy?.id, after.grantId], ["accepted", "bob", ok.grantId]);
    const people = (await t.as("ada").query(api.sharing.participants, { ref: ws.rid })).participants;
    assert.deepEqual(people.map((p) => [p.principalId, p.role, p.via, p.displayName]), [["ada", "owner", null, "Ada Lovelace"], ["bob", "editor", "invitation", "Bob"]]);
    const ops = (await t.as("ada").query(api.workspaces.history, { ref: ws.rid })).items.map((c) => c.op);
    assert.deepEqual(ops.filter((o) => o.startsWith("invitation") || o.startsWith("grant")), ["invitation.created", "invitation.accepted", "grant.created"]);

    // Single use: nobody else can use it again.
    assert.equal((await refusal(t.as(carol).mutation(api.sharing.acceptInvitation, { token: inv.token }))).details.reason, "already_used");
    // An unknown token says nothing about any workspace.
    const unknown = await refusal(t.as(carol).mutation(api.sharing.acceptInvitation, { token: "x".repeat(43) }));
    assert.deepEqual([unknown.code, unknown.details.reason], ["NOT_FOUND", "unknown_invitation"]);
  } finally {
    await t.close();
  }
});

test("invitations: expired, revoked, wrong identity, and simultaneous acceptance are refused; one accept wins", async () => {
  const t = await createTestApp();
  try {
    const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Invite rules" });
    // Expiry: a one-minute invitation, accepted two minutes later.
    const short = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "viewer", ttlMs: 60_000 });
    const expired = await later(120_000, () => refusal(t.as(bob).mutation(api.sharing.acceptInvitation, { token: short.token })));
    assert.deepEqual([expired.code, expired.details.reason], ["FAILED_PRECONDITION", "expired"]);
    assert.equal((await later(120_000, () => t.as("ada").query(api.sharing.invitationList, { ref: ws.rid }))).items[0]!.state, "expired");

    // Revoked.
    const revoked = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "viewer" });
    await t.as("ada").mutation(api.sharing.revokeInvitation, { ref: ws.rid, invitation: revoked.invitation.rid });
    assert.equal((await refusal(t.as(bob).mutation(api.sharing.acceptInvitation, { token: revoked.token }))).details.reason, "revoked");

    // Bound to an identity: only that principal may accept.
    const forLin = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "editor", intendedFor: "lin" });
    const wrong = await refusal(t.as(bob).mutation(api.sharing.acceptInvitation, { token: forLin.token }));
    assert.deepEqual([wrong.code, wrong.details.reason], ["FORBIDDEN", "wrong_identity"]);
    assert.equal((await t.as("lin").mutation(api.sharing.acceptInvitation, { token: forLin.token })).status, "accepted");

    // Two people accept the same link at the same moment: exactly one gets it.
    const race = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "viewer" });
    const results = await Promise.allSettled([bob, carol].map((p) => t.as(p).mutation(api.sharing.acceptInvitation, { token: race.token })));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "single use under concurrency");
    const people = (await t.as("ada").query(api.sharing.participants, { ref: ws.rid })).participants.map((p) => p.principalId);
    assert.equal(people.filter((p) => p === "bob" || p === "carol").length, 1);
  } finally {
    await t.close();
  }
});

test("invitations never lower or unexpectedly raise access, cannot outlive the inviter's authority, and are issued by people only", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await shared(t); // lin is an editor
    // A viewer invitation opened by an editor: nothing changes, the link stays unused for its real recipient.
    const viewerLink = await t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "viewer" });
    assert.equal((await t.as("lin").mutation(api.sharing.acceptInvitation, { token: viewerLink.token })).status, "already_has_access");
    assert.equal((await t.as("lin").query(api.workspaces.get, { ref: ws.rid })).access.level, "write", "still an editor");
    assert.equal((await t.as("ada").query(api.sharing.invitationList, { ref: ws.rid })).items[0]!.state, "pending");
    // The owner opening their own link changes nothing either.
    assert.equal((await t.as("ada").mutation(api.sharing.acceptInvitation, { token: viewerLink.token })).status, "already_has_access");
    // An invitation can only give viewer or editor (never owner), and an agent cannot issue one.
    await assert.rejects(t.as("ada").mutation(api.sharing.invite, { ref: ws.rid, role: "owner" as any }), { code: "INVALID_ARGUMENT" });
    assert.equal((await refusal(t.as(scout).mutation(api.sharing.invite, { ref: ws.rid, role: "viewer" }))).code, "FORBIDDEN");

    // A co-owner (owner-role grant) invites, then loses ownership: the invitation stops working.
    const co = await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: "bob", role: "owner" });
    const fromBob = await t.as(bob).mutation(api.sharing.invite, { ref: ws.rid, role: "editor" });
    await t.as("ada").mutation(api.sharing.changeRole, { ref: ws.rid, grantId: co.grantId, role: "viewer" });
    assert.equal((await refusal(t.as(carol).mutation(api.sharing.acceptInvitation, { token: fromBob.token }))).details.reason, "inviter_lost_access");

    // Changing a role takes effect on the grantee's next call.
    const linGrant = (await t.as("ada").query(api.sharing.participants, { ref: ws.rid })).participants.find((p) => p.principalId === "lin")!;
    await t.as("ada").mutation(api.sharing.changeRole, { ref: ws.rid, grantId: linGrant.grantId!, role: "viewer" });
    assert.equal((await t.as("lin").query(api.workspaces.get, { ref: ws.rid })).access.level, "read");
  } finally {
    await t.close();
  }
});

test("grant expiry is enforced at call time by the running application (moved clock)", async () => {
  const t = await createTestApp();
  try {
    const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Expiring" });
    await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "viewer", ttlMs: 60_000 });
    assert.equal((await t.as("lin").query(api.workspaces.get, { ref: ws.rid })).access.level, "read");
    assert.equal((await later(61_000, () => refusal(t.as("lin").query(api.workspaces.get, { ref: ws.rid })))).code, "FORBIDDEN");
    const people = await later(61_000, () => t.as("ada").query(api.sharing.participants, { ref: ws.rid }));
    assert.deepEqual(people.participants.map((p) => p.principalId), ["ada"], "an expired grant is no longer a participant");
  } finally {
    await t.close();
  }
});
