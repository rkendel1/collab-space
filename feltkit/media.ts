/**
 * Uploaded files: images and other documents put on a canvas. The bytes are FeltKit's file storage; a canvas item
 * names the file by id. Access is the workspace's: an upload link needs write access, a download link needs read
 * access, and a file is only ever served for the workspace it was uploaded to.
 *
 * FeltKit's runtime only: not part of the artifact.
 */
import { fail, s } from "@feltdb/feltkit";
import { app } from "./app.js";
import { requireWorkspace } from "./_access.js";
import { hostFeatures } from "./_host.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Shown in the page. Everything else (SVG and HTML included, which can carry script) only downloads. */
const INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

async function fileOfWorkspace(ctx: any, workspaceRid: string, id: string): Promise<any | null> {
  const file = await ctx.services.files.get(id).catch(() => null);
  return file && file.metadata?.collabWorkspace === workspaceRid ? file : null;
}

hostFeatures.media = {
  check: async (ctx, workspaceRid, fileId) => {
    if (!(await fileOfWorkspace(ctx, workspaceRid, fileId))) fail("INVALID_ARGUMENT", `No uploaded file ${fileId} in this workspace.`);
  },
};

export const upload = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), name: s.string({ minLength: 1, maxLength: 255 }), contentType: s.string({ maxLength: 127 }), size: s.number() },
  returns: s.object({ url: s.string(), expiresAt: s.string() }),
  description: "A single-use link to upload one file to a workspace: PUT the raw bytes to the url, then place an image or file item naming the returned id.",
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    if (!(args.size > 0 && args.size <= MAX_UPLOAD_BYTES)) fail("INVALID_ARGUMENT", `A file is at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
    const link = await ctx.services.files.uploadLink({
      name: args.name,
      contentType: args.contentType || "application/octet-stream",
      metadata: { collabWorkspace: w.rid },
      maxBytes: MAX_UPLOAD_BYTES,
    });
    return { url: link.url, expiresAt: link.expiresAt };
  },
});

export const links = app.query({
  access: "public",
  args: { ref: s.string(), files: s.array(s.string()) },
  returns: s.record(s.string()),
  description: "Short-lived download links for uploaded files of a workspace, by file id.",
  handler: async (ctx, { ref, files }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const out: Record<string, string> = {};
    // Downloading through the file service needs a signed-in caller.
    if (!ctx.auth.principal) return out;
    for (const id of [...new Set(files)].slice(0, 200)) {
      const file = await fileOfWorkspace(ctx, w.rid, id);
      if (!file) continue;
      const link = await ctx.services.files.link(id, { cache: true, disposition: INLINE.has(file.contentType ?? "") ? "inline" : "attachment" });
      out[id] = link.url;
    }
    return out;
  },
});
