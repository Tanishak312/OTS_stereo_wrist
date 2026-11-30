import { DATA_PACKAGE, DATASET, DOMAINS, HARDWARE_SPECS, SETUPS, SKILLS } from "@/lib/catalog";
import { totals } from "@/lib/inventory";
import { loadInventory } from "@/lib/inventory-server";
import { formatHours, formatHoursFine } from "@/lib/selection";

export const metadata = { title: "Catalog · OTS admin" };

// Read-only reference of what the kiosk offers, with the same live numbers the
// kiosk shows (episode index), so reviewers can sanity-check a request.
export default async function CatalogPage() {
  const inv = await loadInventory();
  const all = totals(inv);
  const share = (h: number) => (all.hours ? `${((h / all.hours) * 100).toFixed(1)}%` : "—");
  // One hours column per capture setup (from SETUPS, so a new setup gets its own), then the total.
  const hoursCell = (h: number) => (h > 0 ? formatHoursFine(h) : "—");
  const breakdown = (name: string, filter: { domains?: string[]; skills?: string[] }) => {
    const t = totals(inv, filter);
    return { t, row: [name, ...SETUPS.map((s) => hoursCell(totals(inv, { ...filter, setup: s.id }).hours)), formatHoursFine(t.hours), share(t.hours), formatHours(t.episodes)] };
  };
  const byHours = (a: { t: { hours: number } }, b: { t: { hours: number } }) => b.t.hours - a.t.hours;
  const domainRows = DOMAINS.map((d) => breakdown(d.name, { domains: [d.slug] })).sort(byHours);
  const skillRows = SKILLS.map((s) => breakdown(s.name, { skills: [s.slug] })).sort(byHours);
  const totalRow = ["Total", ...SETUPS.map((s) => hoursCell(totals(inv, { setup: s.id }).hours)), formatHoursFine(all.hours), all.hours ? "100%" : "—", formatHours(all.episodes)];
  const head = (first: string) => [first, ...SETUPS.map((s) => `${s.name} (h)`), "Total (h)", "Share", "Episodes"];
  const align: ("left" | "right")[] = ["left", ...SETUPS.map(() => "right" as const), "right", "right", "right"];
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Catalog</h1>
      <p className="mt-1 text-sm text-muted">
        {inv.source === "live"
          ? "What the kiosk offers, live from the episode index (ots_episodes). Refreshes every 5 minutes."
          : "Couldn't read the episode index, so these are the v3 datasheet estimates. Run the latest supabase/*.sql and check the server log."}
      </p>

      <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Usable hours", `${formatHours(all.hours)} h`],
          ["Episodes", formatHours(all.episodes)],
          ["Task types", inv.tasks === null ? formatHours(DATASET.taskTypes) : formatHours(inv.tasks)],
          ["Operators", formatHours(DATASET.operators)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-line p-4">
            <dt className="text-sm text-muted">{k}</dt>
            <dd className="tabular mt-1 text-2xl font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-8 text-lg font-semibold">Capture setups</h2>
      <Table
        head={["Setup", "Hours", "Episodes"]}
        align={["left", "right", "right"]}
        rows={SETUPS.map((s) => {
          const t = totals(inv, { setup: s.id });
          return [s.name, t.episodes ? `${formatHours(t.hours)} h` : "Coming soon", formatHours(t.episodes)];
        })}
      />

      <h2 className="mt-8 text-lg font-semibold">Environments ({DOMAINS.length})</h2>
      <p className="mt-1 text-sm text-muted">Hours per capture setup; share is of all setups together.</p>
      <Table head={head("Domain")} align={align} rows={domainRows.map((r) => r.row)} total={totalRow} wide />

      <h2 className="mt-8 text-lg font-semibold">Manipulation skills ({SKILLS.length})</h2>
      <p className="mt-1 text-sm text-muted">Hours per capture setup; share is of all setups together.</p>
      <Table head={head("Skill group")} align={align} rows={skillRows.map((r) => r.row)} total={totalRow} wide />

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        <div>
          <h2 className="text-lg font-semibold">Capture hardware</h2>
          <Table head={["Parameter", "Specification"]} align={["left", "left"]} rows={HARDWARE_SPECS} />
        </div>
        <div>
          <h2 className="text-lg font-semibold">Data package</h2>
          <Table head={["Component", "Contents"]} align={["left", "left"]} rows={DATA_PACKAGE} />
        </div>
      </div>
    </>
  );
}

/** `wide`: one column per setup; on a phone it scrolls sideways instead of squeezing every header into a stack. */
function Table({ head, rows, align, total, wide = false }: { head: string[]; rows: (string | number)[][]; align: ("left" | "right")[]; total?: (string | number)[]; wide?: boolean }) {
  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-line">
      <table className={`w-full border-collapse text-sm ${wide ? "min-w-[760px]" : ""}`}>
        <thead className="bg-surface text-xs font-semibold text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={`px-4 py-2.5 align-bottom ${align[i] === "right" ? "text-right" : "text-left"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={String(r[0])}>
              {r.map((c, i) => (
                <td key={i} className={`px-4 py-2.5 ${align[i] === "right" ? "tabular text-right" : ""} ${i === 0 ? "font-medium" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {total && (
          <tfoot className="border-t-2 border-line bg-surface font-semibold">
            <tr>
              {total.map((c, i) => (
                <td key={i} className={`px-4 py-2.5 ${align[i] === "right" ? "tabular text-right" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
