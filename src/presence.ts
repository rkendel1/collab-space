/**
 * Client side of presence (ADR 010). One lease per tab: join on mount, heartbeat every heartbeatMs (a third of
 * the lease's lifetime), rejoin when the server says the lease ended (expired while offline, revoked, server
 * restarted), leave on unmount and on page hide. Cursor positions go out through presence:cursor, throttled,
 * and come back through the workspace.cursor channel; nothing about either is stored by the app.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useConnectionState, useEvent, useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { errorCode } from "./util";

export type Activity = "viewing" | "selecting" | "editing" | "moving" | "idle";
export type PresenceState = { canvas?: string; activity: Activity; object?: string | null };
export type RemoteCursor = { connection: string; principalId: string; principalType: string; displayName: string; canvasRid: string; x: number; y: number; at: number };

/** A random id for this tab: a reload is a new connection; two tabs of one person are two connections. */
function newConnection(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return "c" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const IDLE_AFTER_MS = 60_000;
const CURSOR_THROTTLE_MS = 80;
const CURSOR_STALE_MS = 10_000;

export function usePresence(workspaceRid: string, enabled: boolean, state: PresenceState) {
  const join = useMutation(api.presence.join);
  const heartbeat = useMutation(api.presence.heartbeat);
  const leave = useMutation(api.presence.leave);
  const live = useConnectionState();
  const [connection] = useState(newConnection);
  const [lease, setLease] = useState<string | null>(null);
  const leaseRef = useRef<string | null>(null);
  const [heartbeatMs, setHeartbeatMs] = useState(10_000);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [idle, setIdle] = useState(false);
  /** The last heartbeat or join reached the server. False while they fail (network down, server restarting). */
  const [healthy, setHealthy] = useState(true);
  const lastInput = useRef(Date.now());

  const activity = (): Activity => (idle || document.visibilityState === "hidden" ? "idle" : stateRef.current.activity);

  const doJoin = useCallback(async () => {
    const s = stateRef.current;
    const r = await join({ ref: workspaceRid, connection, client: "browser", ...(s.canvas ? { canvas: s.canvas } : {}), activity: activity(), ...(s.object ? { object: s.object } : {}) });
    leaseRef.current = r.lease;
    setLease(r.lease);
    setHealthy(true);
    setHeartbeatMs(r.heartbeatMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join, workspaceRid, connection]);

  const beat = useCallback(async () => {
    const l = leaseRef.current;
    if (!l) return doJoin();
    const s = stateRef.current;
    try {
      await heartbeat({ lease: l, canvas: s.canvas ?? null, activity: activity(), object: s.object ?? null });
      setHealthy(true);
    } catch (e) {
      // The lease ended (expired while offline, access revoked, server restarted): join again. A FORBIDDEN
      // join means access is gone; presence stays off.
      if (errorCode(e) === "NOT_FOUND") {
        leaseRef.current = null;
        await doJoin().catch(() => setLease(null));
      } else setHealthy(false); // unreachable: keep the lease id and try again soon
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heartbeat, doJoin]);

  // Join when enabled and connected; leave when unmounted.
  useEffect(() => {
    if (!enabled || !live) return;
    void doJoin().catch(() => setLease(null));
    return () => {
      const l = leaseRef.current;
      leaseRef.current = null;
      setLease(null);
      if (l) void leave({ lease: l }).catch(() => {});
    };
  }, [enabled, live, doJoin, leave]);

  // Heartbeat on a timer, and promptly when what we are doing changes.
  // While heartbeats fail, retry every 3 s rather than every heartbeatMs, so the lease is renewed (or rejoined)
  // as soon as the server is reachable again.
  useEffect(() => {
    if (!lease) return;
    const t = setInterval(() => void beat(), healthy ? heartbeatMs : Math.min(3_000, heartbeatMs));
    return () => clearInterval(t);
  }, [lease, heartbeatMs, beat, healthy]);
  const key = `${state.canvas}|${state.activity}|${state.object ?? ""}|${idle}`;
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) {
      firstKey.current = false;
      return;
    }
    if (leaseRef.current) void beat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Idle: no input for a minute, or the tab hidden.
  useEffect(() => {
    const touch = () => {
      lastInput.current = Date.now();
      setIdle((v) => (v ? false : v));
    };
    const vis = () => {
      if (document.visibilityState === "visible") touch();
      if (leaseRef.current) void beat();
    };
    const t = setInterval(() => setIdle(Date.now() - lastInput.current > IDLE_AFTER_MS), 5_000);
    window.addEventListener("pointermove", touch, { passive: true });
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(t);
      window.removeEventListener("pointermove", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [beat]);

  // Closing the tab: try to leave now (otherwise the lease simply expires).
  useEffect(() => {
    const bye = () => {
      const l = leaseRef.current;
      if (l) void leave({ lease: l }).catch(() => {});
    };
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [leave]);

  return { connection, lease, live: live && healthy };
}

export function useParticipants(workspaceRid: string, enabled: boolean) {
  return useQueryState(api.presence.list, enabled ? { ref: workspaceRid } : "skip");
}

/** Send cursor positions (canvas coordinates), at most one every 80 ms, the last one always sent. */
export function useCursorSender(workspaceRid: string, connection: string, canvasRid: string, enabled: boolean) {
  const send = useMutation(api.presence.cursor);
  const pending = useRef<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef(0);
  const inFlight = useRef(false);

  const flush = useCallback(() => {
    timer.current = null;
    const p = pending.current;
    if (!p || inFlight.current) return;
    pending.current = null;
    lastSent.current = Date.now();
    inFlight.current = true;
    void send({ ref: workspaceRid, connection, canvas: canvasRid, x: p.x, y: p.y })
      .catch(() => {})
      .finally(() => {
        inFlight.current = false;
        if (pending.current && !timer.current) timer.current = setTimeout(flush, CURSOR_THROTTLE_MS);
      });
  }, [send, workspaceRid, connection, canvasRid]);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  return useCallback(
    (x: number, y: number) => {
      if (!enabled) return;
      pending.current = { x, y };
      if (timer.current) return;
      const wait = Math.max(0, CURSOR_THROTTLE_MS - (Date.now() - lastSent.current));
      timer.current = setTimeout(flush, wait);
    },
    [enabled, flush],
  );
}

/** Other connections' cursors on this canvas, latest position per connection; dropped after 10 s of silence. */
export function useRemoteCursors(workspaceRid: string, connection: string, canvasRid: string, enabled: boolean) {
  const [cursors, setCursors] = useState<Record<string, RemoteCursor>>({});
  useEvent<Omit<RemoteCursor, "at">>("workspace.cursor", enabled ? { scope: workspaceRid } : "skip", (m) => {
    if (m.connection === connection) return;
    setCursors((c) => ({ ...c, [m.connection]: { ...m, at: Date.now() } }));
  });
  useEffect(() => {
    const t = setInterval(() => {
      setCursors((c) => {
        const now = Date.now();
        const keep = Object.fromEntries(Object.entries(c).filter(([, v]) => now - v.at < CURSOR_STALE_MS));
        return Object.keys(keep).length === Object.keys(c).length ? c : keep;
      });
    }, 2_000);
    return () => clearInterval(t);
  }, []);
  return Object.values(cursors).filter((c) => c.canvasRid === canvasRid);
}
