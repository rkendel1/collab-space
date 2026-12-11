/** Sign-in screens, kept from the FeltKit starter: dev identities, accounts, operator-issued sessions. Controls are stack-ui's. */
import { useState } from "react";
import { useFeltKit } from "@feltdb/feltkit/react";
import { Alert, Button, Form, PageHeader, TextField } from "@stack-ui/react";
import { describeError } from "./util";
import { startSingleSignOn } from "./sso";

export function SignedOut(props: {
  devUsers: Array<{ id: string; name: string; roles: string[] }>;
  accounts: { signUp: boolean; email?: boolean; password?: boolean; magicLink?: boolean; providers?: Array<{ id: string; name: string }> } | null;
  onDevSignIn: (id: string) => void;
  onSignIn: (input: { email: string; password: string }) => Promise<void>;
  onSignUp: (input: { email: string; password: string; name?: string }) => Promise<void>;
}) {
  return (
    <div className="collab-space-narrow">
      {props.devUsers.length ? (
        <>
          <PageHeader title="Sign in" description="Development identities from feltkit/app.ts" />
          <div className="collab-space-stack">
            {props.devUsers.map((u) => (
              <Button key={u.id} label={`${u.name} · ${u.roles.join(", ")}`} onClick={() => props.onDevSignIn(u.id)} />
            ))}
          </div>
        </>
      ) : props.accounts && props.accounts.password === false ? (
        <ProviderSignIn providers={props.accounts.providers ?? []} />
      ) : props.accounts ? (
        <AccountForm signUpOpen={props.accounts.signUp} email={Boolean(props.accounts.email)} providers={props.accounts.providers ?? []} onSignIn={props.onSignIn} onSignUp={props.onSignUp} />
      ) : (
        <SessionForm />
      )}
    </div>
  );
}

/**
 * No dev users and no accounts: access is given by whoever operates the deployment (on AppBoundry,
 * `appboundry admin sessions issue --user <id>`). The session they hand over is pasted here once and exchanged at
 * once for this browser's HttpOnly session cookie (POST /api/auth/cookie, the same contract on FeltKit and
 * AppBoundry): the page never stores it, and no script can read the cookie. Unsafe requests then carry the CSRF
 * value the server hands back. The server decides whether the session is valid, and what it may do.
 */
function SessionForm() {
  const client = useFeltKit();
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const pasted = token.trim();
    if (!pasted) return;
    setError(null);
    setBusy(true);
    setToken("");
    try {
      const response = await fetch("/api/auth/cookie", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", authorization: `Bearer ${pasted}` }, body: "{}" });
      if (!response.ok) {
        setError(
          response.status === 401 || response.status === 403
            ? "That session isn't valid, or it has expired or been revoked. Ask your operator for a new one."
            : response.status === 404
              ? "This host does not offer browser sessions (POST /api/auth/cookie): it needs AppBoundry with web@1 cookie sessions. Ask your operator to upgrade it."
              : `Sign-in failed (HTTP ${response.status}).`,
        );
        return;
      }
      // The cookie is set; the client reads the session (and its CSRF value) through it.
      const session = await client.session();
      if (!session.principal) {
        setError("That session isn't valid, or it has expired or been revoked. Ask your operator for a new one.");
        return;
      }
      // Tell the app (useSession) and the change stream that the identity changed. With cookie transport the client
      // holds no token, so setToken(null) only announces the change: FeltKit's client has no other public way to say
      // "the session changed outside a sign-in call" (an upstream gap, docs/STATUS.md).
      client.setToken(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Sign in" description="Access to this app is given by its operator. Paste the session they issued you." />
      <Form label="Sign in with a session" submitLabel="Sign in" busy={busy} onSubmit={() => void submit()}>
        <TextField id="auth-session" label="Session" type="password" autocomplete="off" spellcheck="false" value={token} onChange={setToken} placeholder="abs_…" required error={error ?? undefined} />
      </Form>
    </>
  );
}


/**
 * Single sign-on is the only way in (feltkit/_sso.ts): no password form, no sign-up. With one provider the page has
 * already gone to it (src/sso.ts); this is what shows while it goes, after a failed attempt, or after signing out.
 */
function ProviderSignIn(props: { providers: Array<{ id: string; name: string }> }) {
  const client = useFeltKit();
  return (
    <>
      <PageHeader title="Sign in" description="Sign in with your organization account. The first time, your account here is made for you." />
      <div className="collab-space-stack">
        {props.providers.map((p) => (
          <Button key={p.id} label={`Continue with ${p.name}`} onClick={() => startSingleSignOn((id) => client.signInWith(id), p.id)} />
        ))}
        {props.providers.length === 0 && <Alert tone="critical">This deployment has no sign-in provider configured. Ask its operator.</Alert>}
      </div>
    </>
  );
}

/** Sign in to an existing account, or create one (auth.accounts in feltkit/app.ts). */
function AccountForm(props: {
  signUpOpen: boolean;
  /** The app sends account e-mail (auth.accounts.email): offer "forgot password". */
  email: boolean;
  providers: Array<{ id: string; name: string }>;
  onSignIn: (input: { email: string; password: string }) => Promise<void>;
  onSignUp: (input: { email: string; password: string; name?: string }) => Promise<void>;
}) {
  const client = useFeltKit();
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = mode === "signup";
  const forgot = mode === "forgot";
  const go = (next: typeof mode) => (setMode(next), setError(null), setInfo(null));
  const submit = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (forgot) setInfo((await client.requestPasswordReset(email)).message);
      else if (creating) {
        await props.onSignUp({ email, password, ...(name.trim() ? { name: name.trim() } : {}) });
        if (!client.tokens.get()) setInfo("Check your e-mail: open the link we sent to verify your address, then sign in.");
      } else await props.onSignIn({ email, password });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  const title = forgot ? "Reset your password" : creating ? "Create your account" : "Sign in";
  return (
    <>
      <PageHeader title={title} />
      {!forgot && props.providers.length > 0 && (
        <div className="collab-space-stack">
          {props.providers.map((p) => (
            <Button key={p.id} label={`Continue with ${p.name}`} onClick={() => client.signInWith(p.id)} />
          ))}
          <p className="collab-space-muted">or with your e-mail address</p>
        </div>
      )}
      {error && <Alert tone="critical">{error}</Alert>}
      {info && <Alert tone="info">{info}</Alert>}
      <Form label={title} submitLabel={forgot ? "Send reset link" : creating ? "Create account" : "Sign in"} busy={busy} onSubmit={() => void submit()}>
        {creating && <TextField id="auth-name" label="Name" value={name} onChange={setName} autocomplete="name" />}
        <TextField id="auth-email" label="E-mail" type="email" value={email} onChange={setEmail} autocomplete="email" required />
        {!forgot && (
          <TextField
            id="auth-password"
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            hint={creating ? "12 or more characters" : undefined}
            autocomplete={creating ? "new-password" : "current-password"}
            minlength={creating ? 12 : undefined}
            required
          />
        )}
      </Form>
      <div className="collab-space-row">
        {mode === "signin" && props.email && <Button variant="ghost" size="sm" label="Forgot your password?" onClick={() => go("forgot")} />}
        {(props.signUpOpen || forgot) && (
          <Button variant="ghost" size="sm" label={creating || forgot ? "Back to sign in" : "Create an account"} onClick={() => go(creating || forgot ? "signin" : "signup")} />
        )}
      </div>
    </>
  );
}

/** A password reset link opened: choose a new password. */
export function ResetForm({ token, onDone }: { token: string; onDone: () => void }) {
  const client = useFeltKit();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      await client.resetPassword(token, password);
      onDone();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Choose a new password" />
      <Form label="Choose a new password" submitLabel="Set password and sign in" busy={busy} onSubmit={() => void submit()}>
        <TextField id="auth-new-password" label="New password" hint="12 or more characters" type="password" value={password} onChange={setPassword} autocomplete="new-password" minlength={12} required error={error ?? undefined} />
      </Form>
    </>
  );
}
