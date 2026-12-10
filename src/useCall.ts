/**
 * A one-shot action call: one POST, one answer. Collab Space's actions return a value and stream nothing, and
 * FeltKit's `useAction` always asks for an event stream, which the AppBoundry 1.16 host refuses for actions
 * ("this host answers it once, when it returns"). `client.action(fn, args)` without stream callbacks is a plain
 * request both hosts serve, so the same UI runs on either.
 */
import { useCallback, useState } from "react";
import { useFeltKit } from "@feltdb/feltkit/react";
import type { ArgsOf, FunctionReference, ResultOf } from "@feltdb/feltkit/client";

export function useActionCall<F extends FunctionReference<"action">>(fn: F) {
  const client = useFeltKit();
  const [running, setRunning] = useState(false);
  const run = useCallback(
    async (args: ArgsOf<F>): Promise<ResultOf<F>> => {
      setRunning(true);
      try {
        return await client.action(fn, args);
      } finally {
        setRunning(false);
      }
    },
    [client, fn],
  );
  return { run, running };
}
