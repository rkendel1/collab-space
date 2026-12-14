import { useCallback, useEffect, useRef, useState } from "react";
import { Notifications } from "./collab/Notifications";
import { useHostFeatures } from "./host";
import { useConnectionState, useFeltKit, useQueryState, useSession } from "@feltdb/feltkit/react";
import { Alert, Button, FreshnessLabel, Loading, Select, Shell, readThemePreference, setThemePreference, type ThemePreference } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { parseWorkspacePath, paths } from "../shared/model";
import { workplaceReturnUrl, type Here } from "../shared/navigation";
import { ResetForm, SignedOut } from "./auth";
import { useSingleSignOn } from "./sso";
import { Home } from "./Home";
import { Invite } from "./Invite";
import { describeError, navigate, usePathname } from "./util";
import { WorkspaceView } from "./WorkspaceView";

type Notice = { tone: "critical" | "info"; text: string } | null;

/** The sidebar's open state is this product's to keep (stack-ui Shell: onSidebarToggle). */
const SIDEBAR_KEY = "collab-space.sidebar";

export function App() {
  const { session, signInAsDevUser, signIn, signUp, signOut } = useSession();
  const live = useConnectionState();
  const path = usePathname();
  const route = parseWorkspacePath(path);
  const [notice, setNotice] = useState<Notice>(null);
  const principal = session?.principal ?? null;
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
    } catch {
      return false;
    }
  });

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

  const report = (error: unknown) => setNotice({ tone: "critical", text: describeError(error) });
  const inform = (text: string) => setNotice({ tone: "info", text });

  const client = useFeltKit();
  // Single sign-on as the only way in: a signed-out page goes straight to the provider (src/sso.ts).
  useSingleSignOn({ ready: Boolean(session), signedIn: Boolean(principal), settings: session?.accounts, failed: notice?.tone === "critical", start: (id) => void client.signInWith(id) });
  const [resetToken, setResetToken] = useState<string | null>(null);
  useEffect(() => {
    void client.handleRedirect().then((r) => {
      if (r?.kind === "reset") setResetToken(r.token);
      else if (r?.kind === "verified") inform(`${r.email} is verified.`);
      else if (r?.kind === "error" || r?.kind === "verify-failed") setNotice({ tone: "critical", text: r.message });
    });
  }, [client]);

  // Back to Workplace, when this deployment names one (WORKPLACE_ORIGIN). The link carries what is on screen,
  // by rid; Workplace re-checks it against this app's own publication (GET /v1/ui) before it keeps it.
  const features = useHostFeatures();
  const workplace = useQueryState(api.navigation.workplace, {});
  const [here, setHere] = useState<Here>({ surface: "workspaces" });
  const onHere = useCallback((h: Here) => setHere(h), []);
  const shown: Here = route ? here : { surface: "workspaces" };
  const workplaceOrigin = workplace.data?.origin ?? null;

  const navigation = [
    { id: "workspaces", label: "Workspaces", href: "/", current: !route && path !== "/invite" },
    ...(route ? [{ id: "workspace", label: "This workspace", href: paths.workspace(route.ref), current: true }] : []),
    ...(workplaceOrigin ? [{ id: "workplace", label: "Back to Workplace", detail: "Leaves Collab Space", href: workplaceReturnUrl(workplaceOrigin, shown), group: "Workplace", order: 100 }] : []),
  ];

  const account = (
    <div className="collab-space-account">
      {principal && features?.host === "feltkit" && <Notifications key={principal.id} />}
      <FreshnessLabel freshness={live ? "live" : "unknown"} source={live ? "Changes from anyone appear immediately" : "Connecting to the change stream"} attrs={{ "data-testid": "live" }} />
      {session && session.devUsers.length > 0 && (
        <Select
          id="collab-space-identity"
          label="Signed in as"
          value={principal?.id ?? ""}
          onChange={(v) => void (v ? signInAsDevUser(v).catch(report) : signOut())}
          options={[{ value: "", label: "Signed out" }, ...session.devUsers.map((u) => ({ value: u.id, label: u.name }))]}
        />
      )}
      {principal && !session?.devUsers.length && <Button variant="ghost" label="Sign out" onClick={() => void signOut().catch(report)} />}
    </div>
  );

  return (
    <Shell
      product={{ name: "Collab Space", homeHref: "/" }}
      navigation={navigation}
      onNavigate={(href) => (/^https?:\/\//.test(href) ? window.location.assign(href) : navigate(href))}
      account={account}
      theme={{ preference: theme, onChange: (p) => setTheme(setThemePreference(p)) }}
      sidebarCollapsed={collapsed}
      onSidebarToggle={(c) => {
        setCollapsed(c);
        try {
          localStorage.setItem(SIDEBAR_KEY, c ? "collapsed" : "open");
        } catch {
          // Storage blocked: the choice lasts until the page reloads.
        }
      }}
      className={route ? "collab-space-shell collab-space-shell--canvas" : "collab-space-shell"}
      mainAttrs={{ "data-collab-space-main": route ? "canvas" : "page" }}
    >
      {notice && (
        <Alert tone={notice.tone} attrs={{ "data-testid": "notice" }} actions={<Button variant="ghost" size="sm" label="Dismiss" onClick={() => setNotice(null)} />}>
          {notice.text}
        </Alert>
      )}

      {!session ? (
        <Loading what="Connecting" />
      ) : resetToken ? (
        <div className="collab-space-narrow">
          <ResetForm token={resetToken} onDone={() => (setResetToken(null), inform("Your password is set. Other sessions were signed out."))} />
        </div>
      ) : path === "/invite" ? (
        <Invite key={principal?.id ?? "anon"} signedIn={Boolean(principal)} onError={report} />
      ) : route ? (
        <WorkspaceView key={route.ref} route={route} signedIn={Boolean(principal)} principalId={principal?.id ?? null} onError={report} onInfo={inform} onHere={onHere} />
      ) : !principal ? (
        <SignedOut devUsers={session.devUsers} accounts={session.accounts ?? null} onDevSignIn={(id) => signInAsDevUser(id).catch(report)} onSignIn={signIn} onSignUp={signUp} />
      ) : (
        <Home onError={report} />
      )}
    </Shell>
  );
}
