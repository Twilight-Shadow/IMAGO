import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { bridge as run, response, root, type BridgeResult } from "@/lib/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const incoming = path.join(root, "runs", "console-memories", "omni", "incoming");
const limit = 512 * 1024 * 1024;
const bridge = (request: Record<string, unknown>): Promise<BridgeResult> => run("omni.web_memory", request);

export async function GET(request: NextRequest) {
  try {
    const params = Object.fromEntries(request.nextUrl.searchParams);
    if (!["list", "info", "graph", "job", "asset", "export", "service"].includes(params.op)) return NextResponse.json({ ok: false, error: "Unknown operation" }, { status: 400 });
    const result = await bridge(params);
    if (result.ok && (params.op === "asset" || params.op === "export")) {
      const file = result.data as { path: string; type?: string; filename?: string };
      return new NextResponse(await readFile(file.path), { headers: {
        "Content-Type": file.type ?? "application/zip", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        ...(file.filename ? { "Content-Disposition": `attachment; filename="${file.filename}"` } : {}),
      } });
    }
    return response(result);
  } catch (error) { return response({ ok: false, error: error instanceof Error ? error.message : "Memory request failed", status: 500 }); }
}

export async function POST(request: NextRequest) {
  let upload: string | null = null;
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== request.headers.get("host")) return NextResponse.json({ ok: false, error: "Cross-origin writes are not allowed" }, { status: 403 });
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      if (Number(request.headers.get("content-length")) > limit + 1024 * 1024) return response({ ok: false, error: "Upload limit is 512 MB", status: 413 });
      const form = await request.formData();
      const op = String(form.get("op")), file = form.get("file");
      if (!["import-memory", "import-history"].includes(op) || !file || typeof file === "string") return response({ ok: false, error: "Choose a file to import", status: 400 });
      if (!file.size || file.size > limit) return response({ ok: false, error: "Choose a nonempty file smaller than 512 MB", status: 413 });
      const extension = path.extname(file.name).toLowerCase();
      if (!(op === "import-memory" ? [".zip"] : [".json", ".zip"]).includes(extension)) return response({ ok: false, error: "Unsupported file format", status: 422 });
      await mkdir(incoming, { recursive: true });
      upload = path.join(incoming, randomUUID() + extension);
      await writeFile(upload, Buffer.from(await file.arrayBuffer()));
      return response(await bridge({ op, path: upload, name: form.get("name") || file.name, date: form.get("date") || null }));
    }
    const body = await request.json();
    if (!["ingest", "ask"].includes(body.op)) return response({ ok: false, error: "Unsupported operation", status: 400 });
    return response(await bridge(body));
  } catch (error) { return response({ ok: false, error: error instanceof Error ? error.message : "Memory request failed", status: 500 }); }
  // An imported file has been copied into its memory; the upload itself is removed.
  finally { if (upload) await unlink(upload).catch(() => {}); }
}
