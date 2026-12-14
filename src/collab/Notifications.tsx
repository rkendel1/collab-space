/** Your mentions and replies (feltkit/mentions.ts). */
import { useCallback, useEffect, useState } from "react";
import { useFeltKit, useMutation } from "@feltdb/feltkit/react";
import { Button, Dialog } from "@stack-ui/react";
import { api } from "../../feltkit/_generated/api";
import { paths } from "../../shared/model";
import { navigate } from "../util";

type Item = { id: string; type: string; title: string; body: string; at: string; read: boolean; workspace: string; object: string };

export function Notifications() {
  const client = useFeltKit();
  const markRead = useMutation(api.mentions.markRead);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ items: Item[]; unread: number }>({ items: [], unread: 0 });
  // The inbox is not a live query: ask every few seconds.
  const load = useCallback(() => void client.query(api.mentions.inbox, {}).then((d) => setData(d as { items: Item[]; unread: number })).catch(() => {}), [client]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5_000);
    return () => clearInterval(t);
  }, [load]);

  const go = (n: Item) => {
    setOpen(false);
    void markRead({ id: n.id }).then(load);
    if (n.workspace && n.object) navigate(paths.object(n.workspace, n.object));
  };
  return (
    <>
      <Button size="sm" variant="ghost" label={data.unread ? `Notifications (${data.unread})` : "Notifications"} attrs={{ "data-testid": "notifications", "data-unread": String(data.unread) }} onClick={() => (load(), setOpen(true))} />
      {open && (
        <Dialog id="notifications" open title="Notifications" onClose={() => setOpen(false)} actions={<Button variant="ghost" label="Close" onClick={() => setOpen(false)} />}>
          {!data.items.length && <p className="collab-space-muted">Nothing yet. You are told here when someone writes @ and your name in a comment, or replies to you.</p>}
          <ul className="collab-space-records">
            {data.items.map((n) => (
              <li key={n.id}>
                <Button size="sm" variant="ghost" className="collab-space-record" attrs={{ "data-testid": "notification", "data-read": n.read ? "true" : "false" }} label={`${n.read ? "" : "● "}${n.title}: ${n.body.slice(0, 80)}`} onClick={() => go(n)} />
              </li>
            ))}
          </ul>
          {data.unread > 0 && <Button size="sm" label="Mark all read" onClick={() => void markRead({}).then(load)} />}
        </Dialog>
      )}
    </>
  );
}
