import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { STAYS_ALOFT, staysAloft } from "../scripts/flyer-fall.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3256 Task 3: the audit of pf2e 8.7.2 flyers whose own text says they stay aloft. It is read from the pack, so it runs
// offline against ~/pf2e-data (tag pf2e-8.7.2) like the other pack audits; a flyer's item text that matches the
// pattern and is not filed in the fixture fails here until it has been read.
// #1909: a missing pf2e data directory skips the scan; a present one at the wrong version fails.
const data = checkPf2eDataDir();
const PACKS = data.packsDir;
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/flyer-stays-aloft-audit.json", import.meta.url), "utf8"));
const plain = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function scan() {
  const re = new RegExp(FIXTURE.pattern, "i");
  let checked = 0;
  const hits = new Set();
  for (const dir of readdirSync(PACKS)) {
    let files;
    try { files = readdirSync(`${PACKS}/${dir}`); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      let d;
      try { d = JSON.parse(readFileSync(`${PACKS}/${dir}/${f}`, "utf8")); } catch { continue; }
      if (!d || Array.isArray(d) || d.type !== "npc") continue;
      if (!(d.system?.attributes?.speed?.otherSpeeds ?? []).some((s) => s?.type === "fly")) continue;
      checked++;
      for (const it of d.items ?? []) {
        if (FIXTURE.itemTypes.includes(it.type) && re.test(plain(it.system?.description?.value))) hits.add(`${d.name}|${it.name}`);
      }
    }
  }
  return { checked, hits };
}

describe("the stays-aloft audit", () => {
  it("found no flyer that stays aloft by its own text, so the exception list is empty and matches the fixture", () => {
    expect(FIXTURE.exceptions).toEqual([]);
    expect(STAYS_ALOFT.map((e) => [e.name, e.descriptionHash])).toEqual(FIXTURE.exceptions.map((e) => [e.name, e.descriptionHash]));
  });
  it.skipIf(data.missing)("the pack scan still finds exactly the filed hits across the same number of flyers", () => {
    requirePf2eDataDir();
    const { checked, hits } = scan();
    expect(checked).toBe(FIXTURE.checked);
    const filed = new Set([...FIXTURE.exceptions, ...FIXTURE.reviewedNotExceptions].map((e) => `${e.actor ?? ""}|${e.item ?? e.name}`));
    expect([...hits].sort()).toEqual([...filed].sort());
  });
  it("an actor holding a listed item is an exception (name and description hash both match), others are not", () => {
    const text = "<p>This creature hovers and never falls.</p>";
    const table = [{ name: "Ever-Floating", descriptionHash: descriptionHash(text), reason: "test" }];
    const actor = (name, html, live) => {
      const items = [{ name, system: { description: { value: html } } }];
      return { items: live ? new (class extends Map { [Symbol.iterator]() { return this.values(); } })(items.map((i, k) => [`i${k}`, i])) : items };
    };
    for (const live of [false, true]) {
      expect(staysAloft(actor("Ever-Floating", text, live), table)).toBe(true);
      expect(staysAloft(actor("Ever-Floating", "<p>Changed.</p>", live), table)).toBe(false);
      expect(staysAloft(actor("Other", text, live), table)).toBe(false);
    }
    expect(staysAloft(actor("Ever-Floating", text, false), [])).toBe(false);
    expect(staysAloft(null, table)).toBe(false);
  });
});
