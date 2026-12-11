import fs from "node:fs";
import path from "node:path";
import { scopedApi } from "@/lib/session";
import { screenshotDir } from "@offerward/core/apply/engine";

const NAME = /^posting-\d+-run-\d+(-after)?\.png$/;

export async function GET(_req: Request, ctx: RouteContext<"/api/screenshots/[file]">) {
  return scopedApi(async () => {
    const { file } = await ctx.params;
    if (!NAME.test(file)) return new Response("Not found", { status: 404 });
    const dir = path.resolve(screenshotDir()); // this account's folder
    const full = path.resolve(dir, file);
    if (path.dirname(full) !== dir) return new Response("Not found", { status: 404 });
    try {
      if (path.dirname(fs.realpathSync(full)) !== fs.realpathSync(dir)) return new Response("Not found", { status: 404 });
    } catch {
      return new Response("Not found", { status: 404 });
    }
    return new Response(new Uint8Array(fs.readFileSync(full)), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
  });
}
