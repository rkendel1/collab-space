import { useEffect, useState } from "react";

export function describeError(error: unknown): string {
  const e = error as { message?: string; code?: string } | null;
  return e?.message ?? String(error);
}

export function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

/** Client-side navigation within the app (no reload). */
export function navigate(path: string, replace = false) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function usePathname(): string {
  const [path, setPath] = useState(() => location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return path;
}

/** Absolute URL for a path on the origin this page was served from (the deployment's own origin). */
export function absolute(path: string): string {
  return `${location.origin}${path}`;
}
