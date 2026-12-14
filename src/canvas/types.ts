import type { ObjectType, Side, ConnectorStyle } from "../../shared/model";

export type Actor = { id: string; type: string; displayName?: string };
export type Obj = { rid: string; type: ObjectType; x: number; y: number; w: number; h: number; z: number; content: Record<string, any>; createdAt: number; updatedAt: number; createdBy: Actor; updatedBy: Actor; revision: number; revisions: Record<string, number> };
export type Rel = { rid: string; from: string; to: string; kind: string; label?: string; style?: ConnectorStyle; fromSide?: Side; toSide?: Side };
export type Box = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };
export type View = { x: number; y: number; zoom: number };

/** An item to create. `key` lets connectors of the same batch name it before it has an id. */
export type Spec = Box & { type: ObjectType; content: Record<string, unknown>; key?: string; z?: number };
/** A connector to create: from/to are object rids or the keys of items in the same batch. */
export type LinkSpec = Omit<Rel, "rid" | "kind"> & { kind?: string };

export const who = (a?: Actor | null) => (a ? a.displayName || a.id : "Someone");
export const isReply = (o: { content: Record<string, any> }) => typeof o.content.parent === "string";
