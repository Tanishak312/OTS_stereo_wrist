"""Build the UMI gripper ("UMI mono head + wrist grippers") episode index for Supabase.

    python scripts/build_umi_index.py <folder with umi_clips.csv, umi_dump.csv, umi_paths.csv>

The three CSVs are local copies of the umi_mono_wrist_grippers Google Sheet (read-only), made in
D:/awign/ots_umi_mono (to_csv.py): the clips tab, the fulfilment dump tab, and each lead's folder
in the georgia-pilot bucket taken from the dump's recording URLs.

Writes data/ots_episodes_umi.csv with the ots_episodes columns, imported like the others:
Table Editor -> ots_episodes -> Insert -> Import data from CSV. Run supabase/017_umi_setup.sql
first (it allows capture_setup 'umi'). Purely local: reads three CSVs, writes one file.

What it decides, and why:
  * Episode = one recording folder, georgia-pilot/PRIMARY/<rig>/<session>/, holding
    head/, wrist_left/ and wrist_right/video.mp4. A lead is one folder; 25 leads were trimmed
    into 2-3 clips of the same folder, all with the same category and task, so their clips are
    summed into the folder's one episode (an admin delivers whole folders anyway).
  * Environment: the clips tab's "category" (the user's choice, 2026-11-30), mapped onto the
    kiosk's environment types (CATEGORY_DOMAIN).
  * Skill: the dump's skill_group, which already uses the kiosk's skill names (SKILL).
  * Difficulty: not in the sheet, left empty (the kiosk hides that filter for this setup).
  * Duration: the sum of the folder's clips' duration_s. Size (stereo_bytes, which the kiosk
    reads as "delivery size"): the sum of their size_gb.
  * Operator ids, rig ids and the signed URLs are NOT copied.
Rows it cannot place are dropped and listed in the report.
"""

import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

CATEGORY_DOMAIN = {
    "Retail and Consumer Goods": "retail-consumer-goods",
    "Creative Workshops": "creative-workshops",
    "Industrial Manufacturing": "industrial-manufacturing",
    "Automotive and Transport": "automotive-transport",
    "Home": "home",
    "Administrative & Office Services": "administrative-office",
    "Healthcare and Pharmacy": "healthcare-pharmacy",
    "Agriculture and Farming": "agriculture-farming",
    "Hospitality": "hospitality",
    "Food and Beverage": "food-beverage",
    "Warehousing and Logistics": "warehousing-logistics",
    "Sports and Recreation": "sports-recreation",
    "Beauty and Personal Care": "beauty-personal-care",
    "Cleaning and Sanitation": "cleaning-sanitation",
    "Clothing and Fashion": "clothing-fashion",
    "Laboratory / Scientific": "laboratory-scientific",
    "Repair Services": "repair-services",
    "Backyard / Yard": "backyard-yard",
    "Other": "other",
    "Construction and Hardware": "construction-hardware",
    "Entertainment and Events": "entertainment-events",
}

# The dump's skill_group -> src/lib/catalog.ts SKILLS slug.
SKILL = {
    "Pick and Place / Object Handling": "pick-place",
    "Assembly & Installation": "assembly",
    "Tool Use & Technical Manipulation": "tool-use",
    "Inventory & Stock Management": "inventory",
    "Organization & Tidying": "organization",
    "Cleaning & Sanitation": "cleaning",
    "Clothing & Laundry": "clothing-laundry",
    "Packing & Bagging": "packing",
    "Electronics & Diagnostics": "electronics",
    "Mechanical / Automotive Work": "mechanical",
    "Retail & Service Operations": "retail-service",
    "Repair & Maintenance": "repair",
    "Dish Handling": "dish-handling",
    "Food Preparation & Cooking": "food-prep",
    "Construction & Building": "construction",
    "Home Appliance Interaction": "appliances",
}

BUCKET = "georgia-pilot"
COLUMNS = ["episode_id", "bucket", "prefix", "capture_setup", "domain", "skill", "difficulty", "duration_s",
           "stereo_bytes", "task_name", "location_name", "environment_l2", "environment_l3"]


def main(src: str) -> None:
    d = Path(src)
    clips = list(csv.DictReader(open(d / "umi_clips.csv", encoding="utf-8")))
    dump = {r["lead_id"]: r for r in csv.DictReader(open(d / "umi_dump.csv", encoding="utf-8"))}
    paths = {r["lead_id"]: r for r in csv.DictReader(open(d / "umi_paths.csv", encoding="utf-8"))}

    by_lead, dropped = defaultdict(list), Counter()
    for c in clips:
        by_lead[c["lead_id"]].append(c)

    out, hours_by = [], defaultdict(float)
    for lead, cs in by_lead.items():
        p, dm = paths.get(lead), dump.get(lead)
        if not p or p["bucket"] != BUCKET or not p["prefix"].endswith("/"):
            dropped["no georgia-pilot folder in the dump"] += 1
            continue
        if not dm:
            dropped["lead not in the dump"] += 1
            continue
        cats, tasks = {c["category"].strip() for c in cs}, {c["task"].strip() for c in cs}
        if len(cats) != 1:
            dropped["clips of one folder in different categories"] += 1
            continue
        domain, skill = CATEGORY_DOMAIN.get(cats.pop()), SKILL.get(dm["skill_group"].strip())
        if not domain:
            dropped[f"unknown category: {cs[0]['category']!r}"] += 1
            continue
        if not skill:
            dropped[f"unknown skill_group: {dm['skill_group']!r}"] += 1
            continue
        try:
            seconds = sum(float(c["duration_s"]) for c in cs)
            size = sum(float(c["size_gb"]) for c in cs) * 1e9
        except ValueError:
            dropped["unreadable duration_s / size_gb"] += 1
            continue
        if seconds <= 0:
            dropped["zero duration"] += 1
            continue
        folder = p["prefix"].rstrip("/").rsplit("/", 1)[-1]
        hours_by[domain] += seconds / 3600
        out.append({
            "episode_id": folder,
            "bucket": BUCKET,
            "prefix": p["prefix"],
            "capture_setup": "umi",
            "domain": domain,
            "skill": skill,
            "difficulty": "",
            "duration_s": round(seconds),
            "stereo_bytes": round(size),
            "task_name": sorted(tasks)[0],
            "location_name": "",
            "environment_l2": dm["environment_l2"].strip(),
            "environment_l3": dm["environment_l3"].strip(),
        })

    ids = Counter(e["episode_id"] for e in out)
    if any(n > 1 for n in ids.values()):
        sys.exit(f"repeated episode ids: {[k for k, n in ids.items() if n > 1][:5]}")

    dest = Path(__file__).resolve().parent.parent / "data" / "ots_episodes_umi.csv"
    dest.parent.mkdir(exist_ok=True)
    with open(dest, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(out)

    total = sum(e["duration_s"] for e in out) / 3600
    print(f"{len(clips)} clips / {len(by_lead)} folders -> {len(out)} episodes, {total:,.2f} h, "
          f"{sum(e['stereo_bytes'] for e in out) / 1e12:.2f} TB -> {dest}")
    for dom, h in sorted(hours_by.items(), key=lambda x: -x[1]):
        print(f"  {dom:26} {h:8.2f} h")
    if dropped:
        print("dropped:")
        for why, n in dropped.most_common():
            print(f"  {n:6}  {why}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
