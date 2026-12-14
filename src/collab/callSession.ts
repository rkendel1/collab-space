/**
 * The browser side of a workspace's video call (feltkit/calls.ts): one peer connection to each other participant.
 * Between two participants, the one with the greater connection id makes the offer, so only one of them does.
 * Offers and answers carry their ICE candidates (no trickle): one message each way.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useEvent, useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../../feltkit/_generated/api";

export type Participant = { connection: string; principalId: string; displayName: string; since: number };
type Joined = { lease: string; heartbeatMs: number; iceServers: RTCIceServer[] };
type Peer = { pc: RTCPeerConnection; startedAt: number };
type Message = { from: string; to: string; data: string };

const GATHER_MS = 3_000;
const RETRY_MS = 10_000;

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((done) => {
    const finish = () => (clearTimeout(timer), pc.removeEventListener("icegatheringstatechange", check), done());
    const check = () => pc.iceGatheringState === "complete" && finish();
    const timer = setTimeout(finish, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

export function useCall(workspaceRid: string, principalId: string | null, onError: (e: unknown) => void) {
  const join = useMutation(api.calls.join);
  const heartbeat = useMutation(api.calls.heartbeat);
  const leaveCall = useMutation(api.calls.leave);
  const signal = useMutation(api.calls.signal);
  const q = useQueryState(api.calls.participants, principalId ? { ref: workspaceRid } : "skip");
  const participants = (q.data ?? []) as Participant[];

  const [connection] = useState(() => "v" + Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, "0")).join(""));
  const [joined, setJoined] = useState<Joined | null>(null);
  const [joining, setJoining] = useState(false);
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<Record<string, MediaStream>>({});
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [tick, setTick] = useState(0);
  const peers = useRef(new Map<string, Peer>());
  const state = useRef<{ joined: Joined | null; local: MediaStream | null }>({ joined, local });
  state.current = { joined, local };

  const drop = useCallback((other: string) => {
    peers.current.get(other)?.pc.close();
    peers.current.delete(other);
    setRemote(({ [other]: _, ...rest }) => rest);
  }, []);

  const connect = useCallback(
    (other: string) => {
      drop(other);
      const pc = new RTCPeerConnection({ iceServers: state.current.joined?.iceServers ?? [] });
      for (const track of state.current.local?.getTracks() ?? []) pc.addTrack(track, state.current.local!);
      // Without a camera or microphone of your own you still see and hear the others.
      for (const kind of ["audio", "video"] as const) if (!state.current.local?.getTracks().some((t) => t.kind === kind)) pc.addTransceiver(kind, { direction: "recvonly" });
      pc.ontrack = (e) => setRemote((r) => ({ ...r, [other]: e.streams[0] ?? new MediaStream([...(r[other]?.getTracks() ?? []), e.track]) }));
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") (drop(other), setTick((n) => n + 1));
      };
      peers.current.set(other, { pc, startedAt: Date.now() });
      return pc;
    },
    [drop],
  );

  const send = useCallback(
    (to: string, description: RTCSessionDescription) => signal({ ref: workspaceRid, from: connection, to, data: JSON.stringify(description) }).catch(onError),
    [signal, workspaceRid, connection, onError],
  );

  useEvent<Message>("workspace.signal", principalId ? { scope: `${workspaceRid}.${principalId}` } : "skip", (m) => {
    if (m.to !== connection || !state.current.joined) return;
    void (async () => {
      const description = JSON.parse(m.data) as RTCSessionDescriptionInit;
      if (description.type === "offer") {
        const pc = connect(m.from);
        await pc.setRemoteDescription(description);
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        await send(m.from, pc.localDescription!);
      } else {
        const peer = peers.current.get(m.from);
        if (peer?.pc.signalingState === "have-local-offer") await peer.pc.setRemoteDescription(description);
      }
    })().catch(onError);
  });

  // Offer to everyone we should, forget those who left, and try again where nothing connected.
  const present = participants.map((p) => p.connection).join(",");
  useEffect(() => {
    if (!joined) return;
    const here = new Set(present.split(",").filter(Boolean));
    for (const other of [...peers.current.keys()]) if (!here.has(other)) drop(other);
    for (const other of here) {
      if (other === connection || connection < other) continue;
      const peer = peers.current.get(other);
      if (peer && (peer.pc.connectionState === "connected" || Date.now() - peer.startedAt < RETRY_MS)) continue;
      const pc = connect(other);
      void (async () => {
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        if (peers.current.get(other)?.pc === pc) await send(other, pc.localDescription!);
      })().catch(onError);
    }
  }, [joined, present, tick, connection, connect, drop, send, onError]);

  useEffect(() => {
    if (!joined) return;
    const retry = setInterval(() => setTick((n) => n + 1), RETRY_MS);
    const beat = setInterval(() => void heartbeat({ lease: joined.lease }).catch(() => {}), joined.heartbeatMs);
    return () => (clearInterval(retry), clearInterval(beat));
  }, [joined, heartbeat]);

  const leave = useCallback(() => {
    const { joined: j, local: stream } = state.current;
    for (const other of [...peers.current.keys()]) drop(other);
    stream?.getTracks().forEach((t) => t.stop());
    if (j) void leaveCall({ lease: j.lease }).catch(() => {});
    state.current = { joined: null, local: null };
    setJoined(null);
    setLocal(null);
    setMuted(false);
    setCameraOff(false);
  }, [drop, leaveCall]);
  // Leaving the workspace leaves the call.
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    const bye = () => leaveRef.current();
    window.addEventListener("pagehide", bye);
    return () => (window.removeEventListener("pagehide", bye), bye());
  }, []);

  const start = async () => {
    if (joining || joined) return;
    setJoining(true);
    let stream: MediaStream | null = null;
    try {
      const media = navigator.mediaDevices;
      if (!media?.getUserMedia) throw new Error("This browser only allows camera and microphone on https or localhost.");
      stream = await media.getUserMedia({ audio: true, video: true }).catch(() => media.getUserMedia({ audio: true })).catch(() => null);
      const r = await join({ ref: workspaceRid, connection });
      const next = { lease: r.lease, heartbeatMs: r.heartbeatMs, iceServers: r.iceServers as unknown as RTCIceServer[] };
      state.current = { joined: next, local: stream };
      setLocal(stream);
      setJoined(next);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      onError(e);
    } finally {
      setJoining(false);
    }
  };

  const toggle = (kind: "audio" | "video") => {
    const off = kind === "audio" ? !muted : !cameraOff;
    for (const t of local?.getTracks() ?? []) if (t.kind === kind) t.enabled = !off;
    (kind === "audio" ? setMuted : setCameraOff)(off);
  };

  return { participants, connection, joined: Boolean(joined), joining, local, remote, muted, cameraOff, start, leave, toggle };
}
