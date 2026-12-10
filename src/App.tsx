import { useEffect, useRef, useState } from "react";
import { useConnectionState, useFeltKit, useSession } from "@feltdb/feltkit/react";
import { parseWorkspacePath } from "../shared/model";
import { ResetForm, SignedOut } from "./auth";
import { Home } from "./Home";
import { Invite } from "./Invite";
import { ThemeToggle } from "./theme";
import { describeError, navigate, usePathname } from "./util";
import { WorkspaceView } from "./WorkspaceView";

type Notice = { tone: "error" | "info"; text: string } | null;

export function App() {
  const { session, signInAsDevUser, signIn, signUp, signOut } = useSession();
  const live = useConnectionState();
  const path = usePathname();
  const route = parseWorkspacePath(path);
  const [notice, setNotice] = useState<Notice>(null);
  const principal = session?.principal ?? null;

  // In development, on the home screen, sign in as the first dev user so the app works on first load.
  // Workspace addresses are left alone: a public workspace is readable without signing in.
  const tried = useRef(false);
  useEffect(() => {
    if (!route && path !== "/invite" && session && !principal && session.devUsers.length && !tried.current) {
      tried.current = true;
      void signInAsDevUser(session.devUsers[0]!.id);
    }
  }, [session, principal, signInAsDevUser, route]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const report = (error: unknown) => setNotice({ tone: "error", text: describeError(error) });
  const inform = (text: string) => setNotice({ tone: "info", text });

  const client = useFeltKit();
  const [resetToken, setResetToken] = useState<string | null>(null);
  useEffect(() => {
    void client.handleRedirect().then((r) => {
      if (r?.kind === "reset") setResetToken(r.token);
      else if (r?.kind === "verified") inform(`${r.email} is verified.`);
      else if (r?.kind === "error" || r?.kind === "verify-failed") setNotice({ tone: "error", text: r.message });
    });
  }, [client]);

  return (
    <div className={`shell ${route ? "shell-canvas" : ""}`}>
      <header className="topbar">
        <a className="brand" href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>
          <img className="mark" src="/feltkit-mark.png" width="26" height="26" alt="" />
          <span className="brand-name">Collab Space</span>
          {session && !session.environment.production && <span className="env">{session.environment.name}</span>}
        </a>
        <div className="topbar-right">
          <span className={`live ${live ? "on" : ""}`} title={live ? "Live: changes from anyone appear here immediately" : "Connecting to the change stream…"}>
            <span className="dot" /> {live ? "Live" : "Connecting"}
          </span>
          {session && session.devUsers.length > 0 && (
            <label className="identity">
              <span className="sr-only">Signed in as</span>
              <select value={principal?.id ?? ""} onChange={(e) => (e.target.value ? signInAsDevUser(e.target.value).catch(report) : signOut())} aria-label="Signed in as">
                <option value="">Signed out</option>
                {session.devUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {principal && !session?.devUsers.length && (
            <button className="ghost signout" onClick={() => void signOut().catch(report)} title={principal.displayName ?? principal.id}>
              Sign out
            </button>
          )}
          <ThemeToggle />
        </div>
      </header>

      {notice && (
        <div className={`notice ${notice.tone}`} role="status">
          {notice.text}
          <button className="ghost" onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {!session ? (
        <div className="center muted">Connecting…</div>
      ) : resetToken ? (
        <div className="center">
          <div className="card narrow">
            <ResetForm token={resetToken} onDone={() => (setResetToken(null), inform("Your password is set. Other sessions were signed out."))} />
          </div>
        </div>
      ) : path === "/invite" ? (
        <Invite key={principal?.id ?? "anon"} signedIn={Boolean(principal)} onError={report} />
      ) : route ? (
        <WorkspaceView key={route.ref} route={route} signedIn={Boolean(principal)} principalId={principal?.id ?? null} onError={report} onInfo={inform} />
      ) : !principal ? (
        <SignedOut devUsers={session.devUsers} accounts={session.accounts ?? null} onDevSignIn={(id) => signInAsDevUser(id).catch(report)} onSignIn={signIn} onSignUp={signUp} />
      ) : (
        <Home onError={report} />
      )}
    </div>
  );
}
