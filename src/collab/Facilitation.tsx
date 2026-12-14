/** The shared timer and the vote of a canvas (feltkit/facilitation.ts). */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { Button } from "@stack-ui/react";
import { api } from "../../feltkit/_generated/api";

export type Round = { id: string; status: "open" | "closed"; votesPerPerson: number; voters: number; mine: Record<string, number>; used: number; totals: Record<string, number> | null };

export function useVote(workspaceRid: string, canvasRid: string, enabled: boolean, onError: (e: unknown) => void) {
  const q = useQueryState(api.facilitation.votes, enabled ? { ref: workspaceRid, canvas: canvasRid } : "skip");
  const cast = useMutation(api.facilitation.vote);
  const run = useMutation(api.facilitation.runVote);
  // One cast after another: quick clicks would otherwise collide on the same ballot.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  return {
    round: (q.data?.round ?? null) as Round | null,
    cast: (object: string, delta: number) => {
      queue.current = queue.current.then(() => cast({ ref: workspaceRid, canvas: canvasRid, object, delta })).catch(onError);
    },
    run: (action: "start" | "close" | "clear", votesPerPerson?: number) => void run({ ref: workspaceRid, canvas: canvasRid, action, ...(votesPerPerson ? { votesPerPerson } : {}) }).catch(onError),
  };
}

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** The countdown everyone sees, and its controls; the vote's state beside it. */
export function Facilitation({ workspaceRid, canvasRid, canWrite, round, onVote, onError, menu, onMenu }: {
  workspaceRid: string;
  canvasRid: string;
  canWrite: boolean;
  round: Round | null;
  onVote: (action: "start" | "close" | "clear", votesPerPerson?: number) => void;
  onError: (e: unknown) => void;
  /** Which start menu is open. */
  menu: "timer" | "vote" | null;
  onMenu: (menu: "timer" | "vote" | null) => void;
}) {
  const q = useQueryState(api.facilitation.timer, { ref: workspaceRid, canvas: canvasRid });
  const set = useMutation(api.facilitation.setTimer);
  const timer = q.data?.timer ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!timer?.endsAt) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [timer?.endsAt]);
  const remaining = timer ? (timer.endsAt !== null ? Math.max(0, timer.endsAt - now) : (timer.remainingMs ?? 0)) : 0;
  const act = (action: "start" | "pause" | "resume" | "add" | "stop", durationMs?: number) => {
    onMenu(null);
    void set({ ref: workspaceRid, canvas: canvasRid, action, ...(durationMs ? { durationMs } : {}) }).catch(onError);
  };
  const button = (label: string, run: () => void) => <Button size="sm" variant="ghost" label={label} onClick={run} />;
  if (!timer && !round && !menu) return null;
  return (
    <div className="collab-space-facilitation">
      {timer && (
        <div className="collab-space-facilitation__row" data-testid="timer" role="group" aria-label="Timer">
          <strong className="collab-space-clock" data-testid="timer-remaining">{remaining === 0 ? "Time is up" : clock(remaining)}</strong>
          {timer.endsAt === null && <span className="collab-space-muted">paused</span>}
          {canWrite && (
            <>
              {remaining > 0 && (timer.endsAt !== null ? button("Pause", () => act("pause")) : button("Resume", () => act("resume")))}
              {button("+1 min", () => act("add", 60_000))}
              {button("Stop", () => act("stop"))}
            </>
          )}
        </div>
      )}
      {round && (
        <div className="collab-space-facilitation__row" data-testid="vote" role="group" aria-label="Vote">
          <strong>{round.status === "open" ? "Voting" : "Vote results"}</strong>
          <span className="collab-space-muted">
            {round.status === "open" ? `you have used ${round.used} of ${round.votesPerPerson} votes · ` : ""}
            {round.voters} voted
          </span>
          {canWrite && (round.status === "open" ? button("End vote", () => onVote("close")) : button("Clear vote", () => onVote("clear")))}
        </div>
      )}
      {menu === "timer" && canWrite && (
        <div className="collab-space-facilitation__row" role="group" aria-label="Start a timer">
          <span>Timer for</span>
          {[1, 3, 5, 10, 15].map((m) => (
            <Button key={m} size="sm" label={`${m} min`} onClick={() => act("start", m * 60_000)} />
          ))}
        </div>
      )}
      {menu === "vote" && canWrite && (
        <div className="collab-space-facilitation__row" role="group" aria-label="Start a vote">
          <span>Votes per person</span>
          {[1, 3, 5, 10].map((n) => (
            <Button key={n} size="sm" label={String(n)} onClick={() => (onMenu(null), onVote("start", n))} />
          ))}
        </div>
      )}
    </div>
  );
}
