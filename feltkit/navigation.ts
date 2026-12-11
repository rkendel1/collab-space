/**
 * Where this deployment hands a person back to: the Workplace origin the operator configured (WORKPLACE_ORIGIN),
 * or null. The browser builds the return address from it (shared/navigation.ts); no request can change it.
 * Public: it is configuration, the same for everyone, and it carries nothing about the caller.
 */
import { s } from "@feltdb/feltkit";
import { parseWorkplaceOrigin } from "../shared/navigation.js";
import { app } from "./app.js";

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export const workplace = app.query({
  access: "public",
  args: {},
  returns: s.object({ origin: s.nullable(s.string()) }),
  handler: async () => ({ origin: parseWorkplaceOrigin(env.WORKPLACE_ORIGIN) }),
});
