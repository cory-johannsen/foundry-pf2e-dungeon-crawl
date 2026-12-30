// #4343: Self-Destruct never armed live: the cancel clause in pf2e 8.7.2's text is `[[/act disable-device dc=N]]`, not the @Check form.
// Texts are read from the pinned pf2e data checkout (the live shape: the item's description html).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseDelayedBlast } from "../scripts/npc-reactions-death.mjs";

const { packsDir } = requirePf2eDataDir();
function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}
const read = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const selfDestructOf = (rel) => read(rel).items.find((i) => i.name === "Self-Destruct");

const SPY = "pathfinder-monster-core-2/clockwork-spy.json";
const DRAGON = "pathfinder-monster-core-2/clockwork-dragon.json";
const SERPENT_SPY = "rusthenge-bestiary/clockwork-serpent-spy.json"; // the @Check form, from a real pack text

describe("parseDelayedBlast on the real pf2e 8.7.2 texts (#4343)", () => {
  it.each([
    ["Clockwork Spy", SPY, { damageFormula: "1d10", damageType: "piercing", distanceFeet: 5, save: "reflex", dc: 16, cancel: { statistic: "thievery", dc: 16 } }],
    ["Clockwork Dragon", DRAGON, { damageFormula: "12d10", damageType: "piercing", distanceFeet: 40, save: "reflex", dc: 37, cancel: { statistic: "thievery", dc: 37 } }],
    ["Clockwork Serpent Spy (the @Check form)", SERPENT_SPY, null],
  ])("%s parses with its own cancel DC and Thievery", (_n, rel, expected) => {
    const item = selfDestructOf(rel);
    const got = parseDelayedBlast({ name: item.name, system: item.system });
    expect(got).not.toBeNull();
    if (expected) expect(got).toEqual(expected);
    expect(got.cancel.statistic).toBe("thievery");
    const dc = Number(/(?:dc[=:])(\d+)/.exec(/(?:\[\[\/act disable-device[^\]]*\]\]|@Check\[thievery[^\]]*\])/.exec(item.system.description.value)[0])[1]);
    expect(got.cancel.dc).toBe(dc);
  });

  it("every pack REACTION named Self-Destruct whose text names a Disable a Device clause parses (only the Juggernaut's power-source damage type is a known, separate shape)", () => {
    const failed = [];
    let checked = 0;
    for (const file of jsonFiles(packsDir)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("Self-Destruct")) continue;
      let actor;
      try { actor = JSON.parse(text); } catch { continue; }
      for (const it of Array.isArray(actor?.items) ? actor.items : []) {
        if (it.name !== "Self-Destruct" || it.system?.actionType?.value !== "reaction") continue;
        if (!/disable-(?:a-)?device/.test(it.system.description?.value ?? "")) continue;
        checked += 1;
        if (!parseDelayedBlast({ name: it.name, system: it.system })) failed.push(`${actor.name}`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    // The Juggernaut (npc core) is a different shape: its damage type is `@actor.flags.system.powerSource`, read from the actor, and its template is
    // `type:emanation`. Supporting it needs the live actor flag, so it stays unparsed (and now warns loudly, #4343) until its own ticket; if it is ever
    // parsed this expectation fails and the entry must go.
    expect(failed).toEqual(["Juggernaut"]);
  });

  it("the /act form takes its DC from dc=N, also when other options precede it, and a bare /act without a DC does not parse", () => {
    const base = (cancel) => ({ name: "Self-Destruct", system: { description: { value: `<p>@Damage[2d6[fire]|options:area-damage] damage in a @Template[emanation|distance:10] (@Check[reflex|dc:20|basic|options:area-effect] save).</p><p>${cancel}</p>` } } });
    expect(parseDelayedBlast(base("[[/act disable-device dc=25]]")).cancel).toEqual({ statistic: "thievery", dc: 25 });
    expect(parseDelayedBlast(base("[[/act disable-device skill=thievery dc=25]]")).cancel.dc).toBe(25);
    expect(parseDelayedBlast(base("[[/act disable-device]]"))).toBeNull();
    expect(parseDelayedBlast(base("[[/act feint dc=25]]"))).toBeNull();
    expect(parseDelayedBlast(base("@Check[thievery|dc:25|traits:action:disable-a-device]")).cancel).toEqual({ statistic: "thievery", dc: 25 });
  });
});
