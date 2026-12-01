"use client";

import { useEffect, useRef, useState } from "react";
import type { SampleFile, SampleSection } from "@/lib/sample-portal";

const size = (b: number) =>
  b >= 1e12
    ? `${(b / 1e12).toLocaleString("en-IN", { maximumFractionDigits: 2 })} TB`
    : b >= 1e9
      ? `${(b / 1e9).toLocaleString("en-IN", { maximumFractionDigits: 1 })} GB`
      : b >= 1e6
        ? `${Math.round(b / 1e6)} MB`
        : `${Math.max(1, Math.round(b / 1e3))} KB`;

const BUTTON = "inline-flex h-9 items-center justify-center rounded-full px-4 text-sm font-semibold whitespace-nowrap";
const total = (fs: SampleFile[]) => fs.reduce((a, f) => a + f.size, 0);
const slug = (prefix: string) =>
  `set-${prefix
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()}`;

/**
 * The whole sample, one section per dataset, each episode a row that opens to its files. Every link asks
 * the server for that one file; it checks the sign-in again and hands back a short-lived link.
 * Relative links, so the page works under a path prefix too.
 */
export function SampleFiles({ access, files, sections }: { access: string; files: SampleFile[]; sections: SampleSection[] }) {
  const [playing, setPlaying] = useState<SampleFile | null>(null);
  const href = (f: SampleFile, as: "view" | "download") => `./${access}/file?${new URLSearchParams({ k: f.key, as })}`;

  if (!files.length) {
    return <p className="mt-8 rounded-2xl border border-line bg-white p-6 text-muted">The files are being added. Please check back a little later.</p>;
  }
  const bySection = new Map<string, SampleFile[]>();
  for (const f of files) bySection.set(f.section, [...(bySection.get(f.section) ?? []), f]);
  const shown = sections.filter((s) => bySection.has(s.prefix));

  const row = (f: SampleFile, label: string) => (
    <li key={f.key} className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px]" title={label}>
          {label}
        </p>
        <p className="text-[13px] text-muted">{size(f.size)}</p>
      </div>
      <div className="flex gap-2">
        {f.video && (
          <button type="button" onClick={() => setPlaying(f)} className={`${BUTTON} border border-line bg-white hover:bg-surface`}>
            Preview
          </button>
        )}
        <a href={href(f, "download")} className={`${BUTTON} bg-brand text-white hover:bg-brand-hover`} rel="noreferrer">
          Download
        </a>
      </div>
    </li>
  );

  return (
    <>
      <p className="mt-5 text-[15px] text-muted">
        {shown.length} datasets · {files.length.toLocaleString("en-IN")} files · {size(total(files))} in all. Download them one at a time; large files can take
        a while.
      </p>
      <nav aria-label="Datasets in this sample" className="mt-4 flex flex-wrap gap-2">
        {shown.map((s) => (
          <a
            key={s.prefix}
            href={`#${slug(s.prefix)}`}
            className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium hover:border-brand hover:text-brand"
          >
            {s.title}
          </a>
        ))}
      </nav>

      <div className="mt-6 space-y-6">
        {shown.map((s) => {
          const list = bySection.get(s.prefix)!;
          const loose = list.filter((f) => !f.episode);
          const episodes = new Map<string, SampleFile[]>();
          for (const f of list) if (f.episode) episodes.set(f.episode, [...(episodes.get(f.episode) ?? []), f]);
          return (
            <section key={s.prefix} id={slug(s.prefix)} className="scroll-mt-6 overflow-hidden rounded-2xl border border-line bg-white">
              <header className="border-b border-line px-4 py-4 lg:px-5">
                <h2 className="text-[19px] font-semibold">{s.title}</h2>
                <p className="mt-0.5 text-sm text-muted">
                  {s.detail ? `${s.detail} · ` : ""}
                  {episodes.size.toLocaleString("en-IN")} {episodes.size === 1 ? "episode" : "episodes"} · {size(total(list))}
                </p>
              </header>
              {loose.length > 0 && <ul className="divide-y divide-line border-b border-line bg-surface/60">{loose.map((f) => row(f, f.path))}</ul>}
              <ul className="divide-y divide-line">
                {[...episodes].map(([ep, eFiles]) =>
                  // An episode that is one file (a UMI clip's MCAP) downloads straight from its row.
                  eFiles.length === 1 ? (
                    row(eFiles[0], `${ep}/${eFiles[0].path}`)
                  ) : (
                    <li key={ep}>
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-surface lg:px-5">
                          <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-90">
                            ▸
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={ep}>
                            {ep}
                          </span>
                          <span className="shrink-0 text-[13px] text-muted">
                            {eFiles.length} {eFiles.length === 1 ? "file" : "files"} · {size(total(eFiles))}
                          </span>
                        </summary>
                        <ul className="divide-y divide-line border-t border-line bg-surface/40">{eFiles.map((f) => row(f, f.path))}</ul>
                      </details>
                    </li>
                  ),
                )}
              </ul>
            </section>
          );
        })}
      </div>
      {playing && <Player title={playing.key} src={href(playing, "view")} onClose={() => setPlaying(null)} />}
    </>
  );
}

function Player({ title, src, onClose }: { title: string; src: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
      className="m-auto w-[min(960px,calc(100vw-32px))] rounded-2xl bg-white p-0 backdrop:bg-black/60"
    >
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <p className="min-w-0 flex-1 truncate font-mono text-[13px]" title={title}>
          {title}
        </p>
        <button type="button" onClick={() => ref.current?.close()} className="h-9 rounded-full border border-line px-4 text-sm font-medium hover:bg-surface">
          Close
        </button>
      </div>
      {failed ? (
        // e.g. an H.265 stereo file in a browser without an H.265 decoder: still downloadable.
        <p className="px-4 py-10 text-center text-muted">This video can&rsquo;t play in this browser. Download it to watch it.</p>
      ) : (
        // Muted, like every preview on the site: recordings can carry voices.
        <video
          src={src}
          controls
          autoPlay
          muted
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
          className="block max-h-[75vh] w-full bg-black"
        />
      )}
    </dialog>
  );
}
