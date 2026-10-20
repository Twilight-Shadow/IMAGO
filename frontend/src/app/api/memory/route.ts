import { NextRequest, NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const root = path.resolve(process.cwd(), "..");
const incoming = path.join(root, "runs", "console-memories", "incoming");
const limit = 512 * 1024 * 1024;

type BridgeResult = { ok: boolean; data?: unknown; error?: string; status?: number };

async function bridge(request: Record<string, unknown>): Promise<BridgeResult> {
  return new Promise((resolve, reject) => {
    const process = spawn(path.join(root, ".venv", "bin", "python"), ["-m", "mira_mem.web_memory"], {
      cwd: root, env: { ...global.process.env, PYTHONPATH: path.join(root, "src") }, stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let error = "";
    const timer = setTimeout(() => { process.kill(); reject(new Error("Memory operation timed out. Reload to check its saved state before retrying.")); }, 180000);
    process.stdout.on("data", (chunk) => {
      output += chunk.toString();
      if (output.length > 64 * 1024 * 1024) { process.kill(); reject(new Error("Memory response is too large")); }
    });
    process.stderr.on("data", (chunk) => { error = (error + chunk.toString()).slice(-2000); });
    process.on("error", (cause) => { clearTimeout(timer); reject(cause); });
    process.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) { console.error("Memory bridge exited", code, error); reject(new Error("Memory service could not complete the operation")); return; }
      try { resolve(JSON.parse(output)); } catch { reject(new Error("Memory service returned an invalid response")); }
    });
    process.stdin.end(JSON.stringify(request));
  });
}

function response(result: BridgeResult) {
  return NextResponse.json(result, { status: result.ok ? 200 : result.status ?? 500, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  try {
    const params = Object.fromEntries(request.nextUrl.searchParams);
    if (!["list", "info", "graph", "record", "job", "asset", "export", "service"].includes(params.op)) return NextResponse.json({ ok: false, error: "Unknown operation" }, { status: 400 });
    const result = await bridge(params);
    if (result.ok && (params.op === "asset" || params.op === "export")) {
      const file = result.data as { path: string; type?: string; filename?: string };
      return new NextResponse(await readFile(file.path), { headers: {
        "Content-Type": file.type ?? "application/zip", "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(file.filename ? { "Content-Disposition": `attachment; filename="${file.filename}"` } : {}),
      } });
    }
    return response(result);
  } catch (error) { return response({ ok: false, error: error instanceof Error ? error.message : "Memory request failed", status: 500 }); }
}

const imageTypes = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"];

export async function POST(request: NextRequest) {
  const uploads: string[] = [];
  async function save(file: File, extension: string) {
    await mkdir(incoming, { recursive: true });
    const target = path.join(incoming, randomUUID() + extension);
    uploads.push(target);
    await writeFile(target, Buffer.from(await file.arrayBuffer()));
    return target;
  }
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== request.headers.get("host")) return NextResponse.json({ ok: false, error: "Cross-origin writes are not allowed" }, { status: 403 });
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      if (Number(request.headers.get("content-length")) > limit + 1024 * 1024) return response({ ok: false, error: "Upload limit is 512 MB", status: 413 });
      const form = await request.formData();
      const op = form.get("op");
      if (op === "ask") {
        const files = form.getAll("images").filter((item): item is File => typeof item !== "string");
        if (files.length > 8) return response({ ok: false, error: "Attach at most 8 images", status: 413 });
        const images = [];
        for (const image of files) {
          const extension = path.extname(image.name).toLowerCase();
          if (!imageTypes.includes(extension) || !image.size || image.size > 10 * 1024 * 1024) return response({ ok: false, error: `${image.name}: choose a JPG, PNG, WebP, GIF or AVIF image under 10 MB`, status: 422 });
          images.push({ path: await save(image, extension), name: image.name });
        }
        return response(await bridge({ op, memory_id: form.get("memory_id"), question: String(form.get("question") ?? ""), date: form.get("date"), images }));
      }
      const file = form.get("file");
      if (!["import-memory", "import-history"].includes(String(op)) || !file || typeof file === "string") return response({ ok: false, error: "Choose a file to import", status: 400 });
      if (!file.size || file.size > limit) return response({ ok: false, error: "Choose a nonempty file smaller than 512 MB", status: 413 });
      const extension = path.extname(file.name).toLowerCase();
      if (!(op === "import-memory" ? [".zip", ".sqlite3", ".db"] : [".json", ".zip"]).includes(extension)) return response({ ok: false, error: "Unsupported file format", status: 422 });
      return response(await bridge({ op, path: await save(file, extension), name: form.get("name") || file.name, date: form.get("date") || null }));
    }
    const body = await request.json();
    if (!["revise", "replay", "ask"].includes(body.op)) return response({ ok: false, error: "Unsupported operation", status: 400 });
    return response(await bridge(body));
  } catch (error) { return response({ ok: false, error: error instanceof Error ? error.message : "Memory request failed", status: 500 }); }
  // Accepted chat images were moved into the memory; anything left in incoming is removed.
  finally { await Promise.all(uploads.map((file) => unlink(file).catch(() => {}))); }
}
