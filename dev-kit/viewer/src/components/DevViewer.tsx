"use client";

// 開発タスク（D1・D2）の成果物ビューア。OUT_DIR の中身を「見る・コピーする・ダウンロードする」だけ。
// 10秒ごとに自分で取り直すので、ファイルが置かれると、再起動なしで表示が増える。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Markdown from "./Markdown";

type FileEntry = { name: string; size: number; mtime: string };
type Manifest = { files: FileEntry[]; versions: Record<string, { elapsed_min?: number } | unknown> | null; meta: Record<string, unknown> | null; truncated: boolean };
type Tab = "report" | "images" | "files" | "notes";

const extOf = (n: string) => (n.includes(".") ? n.slice(n.lastIndexOf(".")).toLowerCase() : "");
const IMG = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const TEXT = new Set([".md", ".txt", ".json", ".csv", ".patch", ".diff", ".py", ".mjs", ".js", ".ts", ".tsx", ".css", ".html", ".sh"]);
const url = (name: string, dl = false) => "/api/files/" + name.split("/").map(encodeURIComponent).join("/") + (dl ? "?download=1" : "");
const fmtSize = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");

export default function DevViewer() {
  const [m, setM] = useState<Manifest | null>(null);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState<Tab>("report");
  const [report, setReport] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [textView, setTextView] = useState<{ name: string; text: string } | null>(null);
  const [copied, setCopied] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/manifest", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const mf = (await r.json()) as Manifest;
      setM(mf);
      setErr(false);
      const rep = mf.files.find((f) => f.name === "report.md");
      if (rep) {
        const t = await fetch(url(rep.name), { cache: "no-store" });
        setReport(t.ok ? await t.text() : null);
      } else setReport(null);
      const n = await fetch("/api/notes", { cache: "no-store" });
      setNotes(n.ok ? await n.text() : "");
    } catch {
      setErr(true);
    }
  }, []);

  useEffect(() => {
    void load();
    timer.current = setInterval(() => void load(), 10000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [load]);

  const images = useMemo(() => (m ? m.files.filter((f) => IMG.has(extOf(f.name))) : []), [m]);
  // before/ と after/ に同じ名前の画像があれば、横に並べる（before/m400-dark/x.png のように、1段深い置き方でも対にする）
  const groups = useMemo(() => {
    const byDir = new Map<string, FileEntry[]>();
    for (const f of images) {
      const d = f.name.includes("/") ? f.name.slice(0, f.name.lastIndexOf("/")) : "(直下)";
      byDir.set(d, [...(byDir.get(d) ?? []), f]);
    }
    return [...byDir.entries()];
  }, [images]);
  const pairs = useMemo(() => {
    const out: { base: string; before: FileEntry; after: FileEntry }[] = [];
    const set = new Map(images.map((f) => [f.name, f]));
    for (const f of images) {
      const mm = /^(.*)\/before\/(.+)$/.exec(f.name);
      if (!mm) continue;
      const a = set.get(`${mm[1]}/after/${mm[2]}`);
      if (a) out.push({ base: mm[2], before: f, after: a });
    }
    return out;
  }, [images]);

  const openText = async (name: string) => {
    try {
      const r = await fetch(url(name), { cache: "no-store" });
      const t = await r.text();
      setTextView({ name, text: t.length > 400000 ? t.slice(0, 400000) + "\n…（長いので、ここまで。全部はダウンロード）" : t });
    } catch {
      setTextView({ name, text: "読み込めませんでした。" });
    }
  };
  const copy = async (name: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(name);
    } catch {
      setCopied("");
      const ta = document.getElementById("dv-textarea") as HTMLTextAreaElement | null;
      ta?.select();
    }
    setTimeout(() => setCopied(""), 2500);
  };

  const title = (m?.meta?.title as string) || "VocaForge 開発タスク";
  const versions = m?.versions ? Object.entries(m.versions) : [];
  const bundle = m?.files.find((f) => f.name === "bundle.zip");

  return (
    <main className="app">
      <header className="header">
        <h1 className="title">{title}</h1>
        <div className="dv-chips">
          {versions.map(([k, v]) => (
            <span key={k} className="dv-chip">
              {k === "draft" ? "通し版" : k === "final" ? "最終版" : k}
              {typeof (v as { elapsed_min?: number })?.elapsed_min === "number" ? ` 経過${(v as { elapsed_min: number }).elapsed_min}分` : ""}
            </span>
          ))}
          {bundle ? (
            <a className="btn btn-primary" href={url(bundle.name, true)}>
              まとめてダウンロード（{fmtSize(bundle.size)}）
            </a>
          ) : null}
        </div>
      </header>

      {err ? <p className="empty">取得に失敗しました。10秒後にもう一度試します。</p> : null}

      <section className="card">
        <div className="tabs" role="tablist" aria-label="表示の切り替え">
          {(
            [
              ["report", "報告"],
              ["images", `画像（${images.length}）`],
              ["files", `ファイル（${m?.files.length ?? 0}）`],
              ["notes", "制作メモ"],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className="tab" onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {tab === "report" ? (
          report ? (
            <>
              <div className="panel-bar">
                <button className="btn" onClick={() => copy("report.md", report)}>
                  {copied === "report.md" ? "コピーしました" : "Markdown をコピー"}
                </button>
              </div>
              <Markdown text={report} />
            </>
          ) : (
            <p className="empty">report.md は、まだありません。</p>
          )
        ) : null}

        {tab === "images" ? (
          images.length === 0 ? (
            <p className="empty">画像は、まだありません。</p>
          ) : (
            <>
              {pairs.length > 0 ? (
                <>
                  <h2 className="dv-h">変更前と変更後</h2>
                  <div className="dv-pairs">
                    {pairs.map((p) => (
                      <div key={p.before.name} className="dv-pair">
                        <p className="dv-cap">{p.base}</p>
                        <div className="dv-pair-row">
                          <figure>
                            <img src={url(p.before.name)} alt={`変更前 ${p.base}`} loading="lazy" onClick={() => setLightbox(p.before.name)} />
                            <figcaption>変更前</figcaption>
                          </figure>
                          <figure>
                            <img src={url(p.after.name)} alt={`変更後 ${p.base}`} loading="lazy" onClick={() => setLightbox(p.after.name)} />
                            <figcaption>変更後</figcaption>
                          </figure>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
              {groups.map(([dir, list]) => (
                <div key={dir}>
                  <h2 className="dv-h">{dir}</h2>
                  <div className="dv-grid">
                    {list.map((f) => (
                      <button key={f.name} className="dv-thumb" onClick={() => setLightbox(f.name)} title={f.name}>
                        <img src={url(f.name)} alt={f.name} loading="lazy" />
                        <span>{f.name.split("/").pop()}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )
        ) : null}

        {tab === "files" ? (
          !m || m.files.length === 0 ? (
            <p className="empty">ファイルは、まだありません。</p>
          ) : (
            <div className="dv-table-wrap">
              <table className="dv-table">
                <thead>
                  <tr>
                    <th>ファイル</th>
                    <th>大きさ</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {m.files.map((f) => (
                    <tr key={f.name}>
                      <td className="dv-name">{f.name}</td>
                      <td className="dv-num">{fmtSize(f.size)}</td>
                      <td className="dv-ops">
                        {TEXT.has(extOf(f.name)) ? (
                          <button className="btn" onClick={() => openText(f.name)}>
                            開く
                          </button>
                        ) : IMG.has(extOf(f.name)) ? (
                          <button className="btn" onClick={() => setLightbox(f.name)}>
                            開く
                          </button>
                        ) : null}
                        <a className="btn" href={url(f.name, true)}>
                          保存
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {m.truncated ? <p className="empty">ファイルが多いので、一部だけを表示しています。</p> : null}
            </div>
          )
        ) : null}

        {tab === "notes" ? (notes ? <Markdown text={notes} /> : <p className="empty">NOTES.md は、まだありません。</p>) : null}
      </section>

      {lightbox ? (
        <div className="dv-modal" role="dialog" aria-modal="true" aria-label="画像" onClick={() => setLightbox(null)}>
          <button className="btn dv-close" onClick={() => setLightbox(null)}>
            閉じる
          </button>
          <img src={url(lightbox)} alt={lightbox} onClick={(e) => e.stopPropagation()} />
        </div>
      ) : null}

      {textView ? (
        <div className="dv-modal" role="dialog" aria-modal="true" aria-label={textView.name} onClick={() => setTextView(null)}>
          <div className="dv-text" onClick={(e) => e.stopPropagation()}>
            <div className="dv-text-bar">
              <strong>{textView.name}</strong>
              <span>
                <button className="btn" onClick={() => copy(textView.name, textView.text)}>
                  {copied === textView.name ? "コピーしました" : "コピー"}
                </button>
                <button className="btn" onClick={() => setTextView(null)}>
                  閉じる
                </button>
              </span>
            </div>
            <textarea id="dv-textarea" readOnly value={textView.text} spellCheck={false} />
          </div>
        </div>
      ) : null}
    </main>
  );
}
