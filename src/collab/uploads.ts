/** Sending files to a workspace (feltkit/media.ts) and turning them into canvas items. */
import { useMemo } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../../feltkit/_generated/api";
import { DEFAULT_SIZE, type ObjectType } from "../../shared/model";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const PICTURE = /^image\/(png|jpeg|gif|webp|avif)$/;

export type Upload = { type: ObjectType; content: Record<string, unknown>; size: { w: number; h: number } };

/** A picture keeps its proportions, at most 480 wide or 360 high. */
async function pictureSize(file: File): Promise<{ w: number; h: number }> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return DEFAULT_SIZE.image;
  const k = Math.min(1, 480 / bitmap.width, 360 / bitmap.height);
  const size = { w: Math.max(48, Math.round(bitmap.width * k)), h: Math.max(48, Math.round(bitmap.height * k)) };
  bitmap.close();
  return size;
}

export function useUpload(workspaceRid: string) {
  const begin = useMutation(api.media.upload);
  return async (file: File): Promise<Upload> => {
    if (!file.size) throw new Error(`${file.name} is empty.`);
    if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
    const contentType = file.type || "application/octet-stream";
    const link = await begin({ ref: workspaceRid, name: file.name, contentType, size: file.size });
    const res = await fetch(link.url, { method: "PUT", body: file, headers: { "content-type": contentType } });
    const answer = await res.json().catch(() => null);
    const id = answer?.id ?? answer?.file?.id ?? answer?.data?.id;
    if (!res.ok || !id) throw new Error(answer?.error?.message ?? `Uploading ${file.name} failed (${res.status}).`);
    const content = { file: id, name: file.name.slice(0, 255), contentType, size: file.size };
    return PICTURE.test(contentType) ? { type: "image", content: { ...content, alt: file.name.slice(0, 500) }, size: await pictureSize(file) } : { type: "file", content, size: DEFAULT_SIZE.file };
  };
}

/** Download links for the uploaded files among these items, by file id. */
export function useFileLinks(workspaceRid: string, items: { content: Record<string, any> }[], enabled: boolean): Record<string, string> {
  const key = items
    .map((o) => o.content.file)
    .filter((f): f is string => typeof f === "string")
    .sort()
    .join("\n");
  const files = useMemo(() => (key ? key.split("\n") : []), [key]);
  const q = useQueryState(api.media.links, enabled && files.length ? { ref: workspaceRid, files } : "skip");
  return (q.data as Record<string, string> | undefined) ?? {};
}

export const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
