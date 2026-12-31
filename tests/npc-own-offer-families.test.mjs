// #4520: the own-offer registry. Every family matches a REAL pf2e 8.7.2 item (the reviewed tables are read from data/ exactly as the module loads them),
// the first match wins in the loop's order, and an ordinary save ability matches nothing.
import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { OWN_OFFER_FAMILIES, ownOfferFamilyOf, ownOfferReason, loadOwnOfferTables } from "../scripts/npc-own-offer-families.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const data = checkPf2eDataDir();
const found = new Map(); // family -> { actor, item } of the first real pack item the family's matcher accepts
const byName = new Map();

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url) => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL(`../${String(url).replace(/^modules\/pf2e-dungeon-crawl\//, "")}`, import.meta.url), "utf8")) }));
  await loadOwnOfferTables();
  if (data.missing) return;
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith(".json")) scan(p);
    }
  };
  const scan = (p) => {
    let d;
    try { d = JSON.parse(readFileSync(p, "utf8")); } catch { return; }
    if (!d || !["npc", "hazard"].includes(d.type)) return;
    const actor = { name: d.name, type: "npc" };
    for (const raw of d.items ?? []) {
      if (raw.type !== "action") continue;
      const item = { id: `i-${raw._id}`, name: raw.name, slug: raw.system?.slug ?? null, type: raw.type, system: raw.system };
      for (const f of OWN_OFFER_FAMILIES) {
        if (found.has(f.family)) continue;
        try { if (f.matches(item, { actor })) found.set(f.family, { actor, item, who: d.name }); } catch { /* none */ }
      }
      byName.set(`${d.name}|${raw.name}`, { actor, item });
    }
  };
  for (const dir of readdirSync(data.packsDir)) if (/bestiary|npc|monster|hazard|kingmaker|adventure/.test(dir)) walk(join(data.packsDir, dir));
});

describe("OWN_OFFER_FAMILIES", () => {
  it("has one row per family, each with an issue number, loop keys and a matcher", () => {
    const names = OWN_OFFER_FAMILIES.map((f) => f.family);
    expect(new Set(names).size).toBe(names.length);
    for (const f of OWN_OFFER_FAMILIES) {
      expect(Number.isInteger(f.issue), f.family).toBe(true);
      expect(f.loopKeys.length, f.family).toBeGreaterThan(0);
      expect(typeof f.matches, f.family).toBe("function");
    }
  });
  it.skipIf(data.missing).each(OWN_OFFER_FAMILIES.map((f) => [f.family]))("%s: a real pack ability is matched by its matcher (live shape: id, slug, derived system)", (family) => {
    expect(found.get(family), `no real pack item matched ${family}: the registry matcher or its table drifted`).toBeTruthy();
  });
  it.skipIf(data.missing)("the first match wins in the loop's order: False Foe is False Foe, not the generic ongoing row, and Vanth's Curse is the ongoing row", () => {
    const foe = byName.get("Japalisura|False Foe");
    expect(ownOfferFamilyOf(foe.item, { actor: foe.actor })).toEqual({ family: "falseFoe", issue: 2765 });
    const curse = [...byName.entries()].find(([k]) => k.endsWith("|Vanth's Curse"))[1];
    expect(ownOfferFamilyOf(curse.item, { actor: curse.actor })?.family).toBe("ongoingEffect");
  });
  it.skipIf(data.missing)("Word of Advice, Consume Soul and Glide resolve to their own family names", () => {
    for (const [key, family] of [["Vizier Archdragon (Spellcaster)|Word of Advice", "wordOfAdvice"], ["Obcisidaemon|Consume Soul", "consumeSoul"], ["Desmohund|Glide", "glide"]]) {
      const { item, actor } = byName.get(key);
      expect(ownOfferFamilyOf(item, { actor })?.family, key).toBe(family);
    }
  });
});

describe("ownOfferFamilyOf", () => {
  const plain = (over = {}) => ({ id: "i1", name: "Made Up Burst", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, description: { value: "<p>Creatures within @Template[burst|distance:10] must attempt a @Check[will|dc:20] save.</p>" } }, ...over });
  it("an ordinary save ability matches nothing, in both item shapes (compendium array traits and a live Set on item.traits)", () => {
    expect(ownOfferFamilyOf(plain(), { actor: { name: "Made Up", type: "npc" } })).toBeNull();
    expect(ownOfferFamilyOf(plain({ traits: new Set(["mental"]) }), { actor: { name: "Made Up", type: "npc" } })).toBeNull();
  });
  it("a missing item, a missing description and a missing context never throw", () => {
    expect(ownOfferFamilyOf(null)).toBeNull();
    expect(ownOfferFamilyOf({ name: "x" })).toBeNull();
    expect(ownOfferFamilyOf(plain({ system: {} }), undefined)).toBeNull();
  });
  it("the reason names the family and issue and points at the candidate list", () => {
    expect(ownOfferReason({ family: "wordOfAdvice", issue: 2831 })).toBe("own-offer: family wordOfAdvice (#2831): read the candidate list; this printout does not evaluate it");
  });
  it("a name alone is not enough: an item renamed to a reviewed ability with other text is no family", () => {
    expect(ownOfferFamilyOf(plain({ name: "Word of Advice" }), { actor: { name: "Made Up", type: "npc" } })).toBeNull();
  });
});
