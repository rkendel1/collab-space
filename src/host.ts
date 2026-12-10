/**
 * What this installation offers beyond workspaces (`host:features`, ADR 019): the same UI runs on FeltKit and on an
 * AppBoundry host, and says "not available here" / "not configured here" instead of calling what is not there.
 * Until the answer arrives, features are assumed absent (nothing is joined or offered that might not exist).
 */
import { useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";

export type SourceStatus = "available" | "not_granted" | "not_configured";
export interface HostFeatures {
  host: "feltkit" | "appboundry";
  presence: boolean;
  edge: boolean;
  sources: Array<{ id: string; via: "integration" | "capability"; status: SourceStatus; detail?: string }>;
}

export function useHostFeatures(): HostFeatures | null {
  const q = useQueryState(api.host.features, {});
  return (q.data as HostFeatures | undefined) ?? null;
}

export function sourceStatus(features: HostFeatures | null, id: string): SourceStatus | null {
  return features?.sources.find((s) => s.id === id)?.status ?? null;
}
