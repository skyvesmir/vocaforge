// サーバー専用: OUT_DIR / NOTES_PATH を「リクエストのたびに」読む（ビルド時には読まない）。
import { promises as fs } from "node:fs";
import path from "node:path";

/** 返してよい拡張子と Content-Type。HTML・JS・SVG は、画面の中で動かないよう、文字として返す。 */
export const MIME: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".patch": "text/plain; charset=utf-8",
  ".diff": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".mjs": "text/plain; charset=utf-8",
  ".js": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".tsx": "text/plain; charset=utf-8",
  ".css": "text/plain; charset=utf-8",
  ".html": "text/plain; charset=utf-8",
  ".sh": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
};
export const TEXT_EXT = new Set([".md", ".txt", ".json", ".csv", ".patch", ".diff", ".py", ".mjs", ".js", ".ts", ".tsx", ".css", ".html", ".sh"]);
export const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

const MAX_FILES = 3000;
const MAX_DEPTH = 6;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_NOTES_BYTES = 2 * 1024 * 1024;

export type FileEntry = { name: string; size: number; mtime: string };
export type Manifest = { files: FileEntry[]; versions: Record<string, unknown> | null; meta: Record<string, unknown> | null; truncated: boolean };

export function outDir(): string {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.OUT_DIR || "out");
}
export function notesPath(): string {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.NOTES_PATH || "NOTES.md");
}

async function walk(root: string, rel: string, depth: number, acc: FileEntry[]): Promise<void> {
  if (depth > MAX_DEPTH || acc.length >= MAX_FILES) return;
  let entries;
  try {
    entries = await fs.readdir(path.join(/* turbopackIgnore: true */ root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules" || acc.length >= MAX_FILES) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      await walk(root, r, depth + 1, acc);
    } else if (e.isFile() && Object.prototype.hasOwnProperty.call(MIME, path.extname(e.name).toLowerCase())) {
      try {
        const st = await fs.stat(path.join(/* turbopackIgnore: true */ root, r));
        acc.push({ name: r, size: st.size, mtime: st.mtime.toISOString() });
      } catch {
        // 消えた
      }
    }
  }
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_JSON_BYTES) return null;
    let text = await fs.readFile(file, "utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function getManifest(): Promise<Manifest> {
  const root = outDir();
  const files: FileEntry[] = [];
  await walk(root, "", 0, files);
  const [versions, meta] = await Promise.all([readJson(path.join(root, "versions.json")), readJson(path.join(root, "meta.json"))]);
  return { files, versions, meta, truncated: files.length >= MAX_FILES };
}

export async function getNotes(): Promise<string> {
  const p = notesPath();
  try {
    const st = await fs.stat(p);
    if (!st.isFile()) return "";
    const fh = await fs.open(p, "r");
    try {
      const n = Math.min(st.size, MAX_NOTES_BYTES);
      const buf = Buffer.alloc(n);
      const { bytesRead } = await fh.read(buf, 0, n, 0);
      const text = buf.subarray(0, bytesRead).toString("utf8");
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    } finally {
      await fh.close();
    }
  } catch {
    return "";
  }
}

export type ResolvedFile = { abs: string; name: string; type: string };

function decodeSegment(seg: string): string | null {
  let cur = seg;
  for (let i = 0; i < 4; i++) {
    let next: string;
    try {
      next = decodeURIComponent(cur);
    } catch {
      return cur;
    }
    if (next === cur) return cur;
    cur = next;
  }
  return null;
}

/** /api/files/[...path] の指定を、OUT_DIR の中の実在するファイルに解決する。だめなら null（→ 404）。 */
export async function resolveFile(root: string, segments: readonly string[]): Promise<ResolvedFile | null> {
  if (!Array.isArray(segments) || segments.length === 0 || segments.length > 16) return null;
  const parts: string[] = [];
  for (const raw of segments) {
    if (typeof raw !== "string") return null;
    const seg = decodeSegment(raw);
    if (seg === null || seg === "" || seg.length > 255) return null;
    if (seg === "." || seg === ".." || seg.startsWith(".")) return null;
    // eslint-disable-next-line no-control-regex
    if (/[\\/:\u0000-\u001f\u007f]/.test(seg)) return null;
    parts.push(seg);
  }
  const name = parts[parts.length - 1];
  const ext = path.extname(name).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MIME, ext)) return null;
  const abs = path.resolve(/* turbopackIgnore: true */ root, ...parts);
  if (!abs.startsWith(root + path.sep)) return null;
  try {
    const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(abs)]);
    if (!real.startsWith(realRoot + path.sep)) return null;
    const st = await fs.stat(real);
    if (!st.isFile()) return null;
    return { abs: real, name, type: MIME[ext] };
  } catch {
    return null;
  }
}
