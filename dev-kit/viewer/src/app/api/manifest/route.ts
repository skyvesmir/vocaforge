import { getManifest } from "@/lib/outdir";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// { files:[{name,size,mtime}], versions, meta, truncated }
export async function GET() {
  const manifest = await getManifest();
  return Response.json(manifest, { headers: { "Cache-Control": "no-store" } });
}
