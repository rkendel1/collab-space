/** The call's controls and pictures, floating over the canvas. */
import { useEffect, useRef } from "react";
import { Button } from "@stack-ui/react";
import { useCall } from "./callSession";

function Video({ stream, name, own }: { stream: MediaStream | null; name: string; own?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return (
    <figure className="collab-space-call__tile" data-testid="call-tile" data-own={own ? "true" : "false"}>
      <video ref={ref} autoPlay playsInline muted={own} />
      <figcaption>{name}</figcaption>
    </figure>
  );
}

export function Call({ workspaceRid, principalId, onError }: { workspaceRid: string; principalId: string; onError: (e: unknown) => void }) {
  const call = useCall(workspaceRid, principalId, onError);
  const others = call.participants.filter((p) => p.connection !== call.connection);
  if (!call.joined)
    return <Button size="sm" label={others.length ? `Join call (${others.length})` : "Start call"} busy={call.joining} attrs={{ "data-testid": "call-join" }} onClick={() => void call.start()} />;
  return (
    <>
      <div className="collab-space-call" data-testid="call" role="group" aria-label="Video call">
        <strong data-testid="call-state">In a call</strong>
        <div className="collab-space-call__tiles">
          <Video stream={call.local} name={call.local ? "You" : "You (no camera or microphone)"} own />
          {others.map((p) => (
            <Video key={p.connection} stream={call.remote[p.connection] ?? null} name={call.remote[p.connection] ? p.displayName : `${p.displayName} · connecting…`} />
          ))}
        </div>
        <div className="collab-space-row">
          <Button size="sm" label={call.muted ? "Unmute" : "Mute"} attrs={{ "aria-pressed": call.muted ? "true" : "false" }} onClick={() => call.toggle("audio")} />
          <Button size="sm" label={call.cameraOff ? "Camera on" : "Camera off"} attrs={{ "aria-pressed": call.cameraOff ? "true" : "false" }} onClick={() => call.toggle("video")} />
          <Button size="sm" variant="danger" label="Leave call" onClick={call.leave} />
        </div>
      </div>
    </>
  );
}
