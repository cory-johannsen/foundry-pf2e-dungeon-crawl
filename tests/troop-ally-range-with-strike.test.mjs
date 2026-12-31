// #4441 rows 5/6: Word of Advice (word-of-advice.mjs wordAllies) and I Am the Law! (ally-reaction-grants.mjs scan) measure the ally's range from the
// ally's NEAREST troop segment. No pack troop has a melee item today (so none is reachable live), so this test gives a fake LIVE-shaped troop a Strike:
// the ally is a combatant whose actor carries the `troop` trait, whose own token (the lead) is out of range, and whose `tokens` (CombatantPF2e#tokens: the
// own token repeated, then every segment) hold a second segment inside the range. All segments share the troop's base actor id, as live.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateWordTable, wordAllies, setWordTable, wordEntryFor } from "../scripts/word-of-advice.mjs";
import { validateGrantTable, grantAllies, setGrantTable, grantEntryFor } from "../scripts/ally-reaction-grants.mjs";
import { wordSetup, realCore, G } from "./helpers/word-of-advice-fixture.mjs";
import { grantSetup, realGrantCore } from "./helpers/ally-reaction-grants-fixture.mjs";

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const WORD = validateWordTable(read("data/npc-word-of-advice.json")).entries;
const GRANT = validateGrantTable(read("data/npc-ally-reaction-grants.json")).entries;
beforeAll(() => { setWordTable(WORD); setGrantTable(GRANT); });
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

/** Turns `ally` into a two-segment troop: the lead (own token) at `leadGx`, a second segment at `nearGx`; both 2x2, one base actor id (`flags.pf2e.troop.id`). */
function makeTroop(ally, { leadGx, nearGx, live }) {
  ally.actor.system.traits = { ...ally.actor.system.traits, value: live ? ["troop", "humanoid"] : ["troop"] };
  const seg = (id, gx) => ({ ...ally.token, id, x: gx * G, y: ally.token.y, width: 2, height: 2, flags: { pf2e: { troop: { id: "troop-a", linked: false } } } });
  const lead = seg("seg-lead", leadGx);
  const near = seg("seg-near", nearGx);
  ally.token = lead;
  Object.defineProperty(ally, "tokens", { get: () => [lead, lead, near], configurable: true });
  return ally;
}

describe.each([[false], [true]])("a troop ally that HAS a Strike (live shape %s)", (live) => {
  it("Word of Advice: out of range from the lead, in range from the nearest segment: eligible", () => {
    const s = wordSetup({ live, tier: "young", allies: [{ id: "ally", gx: 3 }], foes: [{ id: "foe", gx: 4 }] });
    const entry = wordEntryFor(s.item, WORD);
    const ally = makeTroop(s.allies[0], { leadGx: 20, nearGx: 3, live });
    const core = realCore(s).core;
    expect(wordAllies(s.combat, s.dragon, entry, core).map((c) => c.id)).toEqual(["ally"]);
    // control: the same ally with only its out-of-range lead segment is NOT eligible
    Object.defineProperty(ally, "tokens", { get: () => [ally.token], configurable: true });
    expect(wordAllies(s.combat, s.dragon, entry, core)).toEqual([]);
  });
  it("I Am the Law!: out of range from the lead, in range from the nearest segment: chosen", () => {
    const s = grantSetup({ which: "law", live, foes: [{ id: "foe", gx: 4 }], allies: [{ id: "ally", gx: 3, reach: 25 }] });
    const entry = grantEntryFor(s.item, GRANT);
    const ally = makeTroop(s.combat.combatants.find((c) => c.id === "ally"), { leadGx: 20, nearGx: 3, live });
    const core = realGrantCore().core;
    expect(grantAllies(s.combat, s.user, entry, core).map((c) => c.id)).toEqual(["ally"]);
    Object.defineProperty(ally, "tokens", { get: () => [ally.token], configurable: true });
    expect(grantAllies(s.combat, s.user, entry, core)).toEqual([]);
  });
});
