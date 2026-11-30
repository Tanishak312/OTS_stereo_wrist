import { readFileSync } from "node:fs";
import { settings } from "./settings";
import { estimateInventory, parseInventory, type Inventory } from "./inventory";
import { kioskClient } from "./supabase";

/** Full datasets include MCAP, so their sizes count it. Set on the server. */
const mcapOffered = () => process.env.OFFER_MCAP?.trim() === "true";

// Kept in memory for INVENTORY_TTL_S (5 min): the index only changes when a new sheet is imported,
// and no page should wait on Supabase for every visitor. Visitors arriving together share one
// Supabase call. Used by the kiosk page, the request check in app/actions.ts and the admin portal.
// Each server copy keeps its own; with many copies this moves to Redis.
let live: { at: number; inv: Inventory } | null = null;
let loading: Promise<Inventory> | null = null;

async function loadLive(): Promise<Inventory> {
  if (live && Date.now() - live.at < settings.inventoryTtlMs) return live.inv;
  loading ??= (async () => {
    try {
      const { data, error } = await kioskClient().rpc("ots_inventory");
      // Throw so a failure isn't cached; the caller falls back for this request only.
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      const inv = parseInventory(data);
      live = { at: Date.now(), inv };
      return inv;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

type Cell = Inventory["cells"][number];
let devCells: { file: string; cells: Cell[] } | null = null;

/** One CSV line into fields (quoted fields may hold commas and doubled quotes). */
function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") out.push(cur), (cur = "");
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * LOCAL DEVELOPMENT ONLY (never in a production build): OTS_DEV_EPISODES_CSV names an episode CSV
 * not yet imported into Supabase (e.g. data/ots_episodes_umi.csv, from scripts/build_umi_index.py),
 * and its setups' numbers replace the database's for them, so a new setup can be seen with
 * `npm run dev` before its rows go into the live database. Unset: the inventory is untouched.
 */
function withDevEpisodes(inv: Inventory): Inventory {
  const file = process.env.OTS_DEV_EPISODES_CSV?.trim();
  if (!file || process.env.NODE_ENV === "production") return inv;
  if (devCells?.file !== file) {
    const [head, ...lines] = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
    const col = Object.fromEntries(csvFields(head).map((h, i) => [h, i]));
    const agg = new Map<string, Cell>();
    for (const line of lines) {
      const f = csvFields(line);
      const cell: Cell = [f[col.capture_setup], f[col.domain], f[col.skill], f[col.difficulty] || "null", 0, 0, 0, 0];
      const key = cell.slice(0, 4).join("|");
      const c = agg.get(key) ?? cell;
      c[4] += 1;
      c[5] += Number(f[col.duration_s]) || 0;
      c[6] += Number(f[col.stereo_bytes]) || 0;
      agg.set(key, c);
    }
    devCells = { file, cells: [...agg.values()] };
    console.warn(`[inventory] DEV: ${lines.length} episodes from ${file} replace the database's numbers for their setups`);
  }
  const setups = new Set(devCells.cells.map((c) => c[0]));
  return { ...inv, cells: [...inv.cells.filter((c) => !setups.has(c[0])), ...devCells.cells] };
}

/** Live catalogue numbers, or the datasheet estimate (logged) if Supabase can't serve them. */
export async function loadInventory(): Promise<Inventory> {
  return withDevEpisodes(await loadBase());
}

async function loadBase(): Promise<Inventory> {
  try {
    return { ...(await loadLive()), mcap: mcapOffered() };
  } catch (e) {
    const code = (e as { code?: string }).code;
    const hint = code === "PGRST202" ? " -> run supabase/005_inventory.sql" : "";
    // A stale copy beats the estimate: serve the last good one if there is one.
    if (live) {
      console.warn(`[inventory] Supabase failed, serving the last good copy${hint}:`, e instanceof Error ? e.message : e);
      return { ...live.inv, mcap: mcapOffered() };
    }
    console.warn(`[inventory] falling back to datasheet estimate${hint}:`, e instanceof Error ? e.message : e);
    return { ...estimateInventory(), mcap: mcapOffered() };
  }
}
