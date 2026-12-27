// #4077: pf2e 8.7.2 refuses a Combatant for a minion-trait actor (createEmbeddedDocuments("Combatant") returns []), and an animal companion IS a minion, so the
// united companion has a TOKEN on the scene and no combatant. The shared-space reads (sharingPartnerOf, coverSharedWith, the We Are One toggle) must find it through the
// scene token and the pair flags. Live shape: the companion is the real pack wolf (traits [animal, minion], an NPC), a token with `actor` and `parent`, absent from combat.combatants.
// Expected numbers are the verifier's live ones (#3985 check on 0.134.655, companion temporarily made a combatant): shared-cell Lesser Cover = AC +1 (17 -> 18).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { pairUnited, sharingPartnerOf, coverSharedWith, withWeAreOneToggle, setWeAreOnePin, unitedPartnerIds, TOGGLE_DOMAIN, TOGGLE_OPTION } from "../scripts/united-companions.mjs";
import { coverBetween } from "../scripts/cover-calc.mjs";
import { coverInputFor } from "../scripts/dungeon-combat.mjs";
import { stubGlobals } from "./helpers/troop-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const pack = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8"));
const WE_ARE_ONE = pack("feats/archetype/beast-lord/level-14/we-are-one.json");
const DEDICATION = pack("feats/archetype/beast-lord/level-12/beast-lord-dedication.json");
const WOLF = pack("pfs-season-1-bestiary/1-04/animal-companion-wolf-1-2.json");
const PIN = JSON.parse(readFileSync(new URL("../data/united-companion-we-are-one.json", import.meta.url), "utf8"));
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

let n = 0;
function makeItem(owner, source, extra = {}) {
  const it = { ...structuredClone(source), id: `it${String(++n).padStart(14, "0")}`, slug: slugOf(source.name), flags: structuredClone(source.flags ?? {}), ...extra };
  it.setFlag = vi.fn(async (m, k, v) => { it.flags[m] = { ...(it.flags[m] ?? {}), [k]: v }; });
  it.delete = vi.fn(async () => { owner.items.delete(it); });
  return it;
}
function makeActor(id, name, { type, feats = [], traits = [], hp = 20 } = {}) {
  const actor = { id, name, type, isToken: false, items: new Set(), flags: { [MODULE]: {} }, system: { attributes: { hp: { value: hp } }, traits: { value: traits, size: { value: "med" } } }, statuses: new Set(), on: new Set(), toggles: [] };
  actor.getFlag = (m, k) => actor.flags[m]?.[k];
  actor.setFlag = vi.fn(async (m, k, v) => { actor.flags[m] = { ...(actor.flags[m] ?? {}), [k]: v }; });
  actor.toggleRollOption = vi.fn(async (domain, option, itemId, value) => { actor.toggles.push({ domain, option, itemId, value }); const key = `${domain}|${option}|${itemId}`; if (value) actor.on.add(key); else actor.on.delete(key); });
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => { const it = makeItem(actor, s); actor.items.add(it); return it; }));
  for (const f of feats) actor.items.add(makeItem(actor, f, { type: "feat" }));
  return actor;
}
let scene;
function token(id, gx, gy, actor, { disposition = 1 } = {}) {
  const t = { id, x: gx * G, y: gy * G, width: 1, height: 1, disposition, actor, parent: scene, flags: {}, getFlag: () => undefined, name: actor.name };
  scene.tokens.push(t);
  return t;
}
const combatantOf = (tok) => ({ id: `c-${tok.id}`, name: tok.name, tokenId: tok.id, token: tok, actor: tok.actor, isDefeated: false, getFlag: () => undefined, flags: {} });

/** A lord (a combatant) and a minion wolf companion (a token, NO combatant: pf2e refuses one), both on the scene, paired; a hostile foe combatant. */
async function setup({ wolfCell = [3, 3], withCombatant = false } = {}) {
  scene = { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [] };
  const combat = { id: "combat1", round: 1, turn: 0, combatants: [], getFlag: () => undefined, scene };
  const lord = makeActor("lord-actor", "Beast Lord", { type: "character", feats: [DEDICATION, WE_ARE_ONE] });
  const wolf = makeActor("wolf-actor", "Wolf", { type: "npc", traits: [...WOLF.system.traits.value] });
  const lt = token("lt", 3, 3, lord);
  const wt = token("wt", ...wolfCell, wolf);
  const ft = token("ft", 8, 3, makeActor("foe-actor", "Foe", { type: "npc", traits: [] }), { disposition: -1 });
  const lc = combatantOf(lt);
  const fc = combatantOf(ft);
  combat.combatants.push(lc, fc);
  const wc = withCombatant ? combatantOf(wt) : null;
  if (wc) combat.combatants.push(wc);
  await pairUnited(lt, wt);
  return { combat, lord, wolf, lt, wt, lc, fc, wc };
}

beforeEach(() => {
  stubGlobals();
  game.i18n.localize = (k) => k;
  globalThis.fromUuid = vi.fn(async () => null);
  setWeAreOnePin(PIN);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); setWeAreOnePin(null); });

describe("#4077: a minion-trait companion with a token and no combatant", () => {
  it("the fixture has the live shape: a minion NPC, absent from combat.combatants", async () => {
    const s = await setup();
    expect(s.wolf.system.traits.value).toContain("minion");
    expect(s.combat.combatants.map((c) => c.tokenId)).not.toContain("wt");
  });
  it("the lord's partner is found through the token: sharing the cell gives a partner, apart gives none", async () => {
    const s = await setup();
    expect(sharingPartnerOf(s.combat, s.lc)?.token).toBe(s.wt);
    const apart = await setup({ wolfCell: [3, 6] });
    expect(sharingPartnerOf(apart.combat, apart.lc)).toBeNull();
  });
  it("Lesser Cover for a shared cell: the foe attacking the lord sees AC +1 (17 -> 18); apart or unpaired gives 0", async () => {
    const s = await setup();
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBe("wt");
    const input = coverInputFor(s.combat, s.fc, s.lc);
    expect(input.sharedWith).toBe("wt");
    const cover = coverBetween(input);
    expect(cover).toMatchObject({ level: "lesser", bonus: 1, source: "sharedSpace" });
    expect(17 + cover.bonus).toBe(18);
    const apart = await setup({ wolfCell: [3, 6] });
    expect("sharedWith" in coverInputFor(apart.combat, apart.fc, apart.lc)).toBe(false);
  });
  it("a defeated companion (0 HP, or the dead status) gives nothing", async () => {
    const s = await setup();
    s.wolf.system.attributes.hp.value = 0;
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBeNull();
    const d = await setup();
    d.wolf.statuses.add("dead");
    expect(coverSharedWith(d.combat, d.fc, d.lc)).toBeNull();
  });
  it("a half-cleaned pair (the wolf's flag cleared) and an unpaired lord give nothing", async () => {
    const s = await setup();
    s.wolf.flags[MODULE] = {};
    expect(sharingPartnerOf(s.combat, s.lc)).toBeNull();
    const u = await setup();
    u.lord.flags[MODULE] = {};
    expect(sharingPartnerOf(u.combat, u.lc)).toBeNull();
  });
  it("a third creature in the cell is not the partner: only the paired token counts", async () => {
    const s = await setup({ wolfCell: [5, 5] });
    token("other", 3, 3, makeActor("other-actor", "Other", { type: "npc", traits: ["minion"] }));
    expect(sharingPartnerOf(s.combat, s.lc)).toBeNull();
  });
  it("the lord's first Strike while sharing runs with the we-are-one toggle (Off-Guard 16 -> 14 is pf2e's EphemeralEffect), spent on the attempt; the second runs plain", async () => {
    const s = await setup();
    const seen = [];
    const strike = () => withWeAreOneToggle(s.combat, s.lc, { token: s.fc.token }, "strike", async () => { seen.push(s.lord.on.size > 0); return "failure"; });
    await strike();
    await strike();
    expect(seen).toEqual([true, false]);
    expect(s.lord.toggles[0]).toMatchObject({ domain: TOGGLE_DOMAIN, option: TOGGLE_OPTION, value: true });
    expect(s.lord.on.size).toBe(0);
  });
  it("the occupancy exemption is unchanged: a companion without a combatant is in no combatant list, so there is nothing to exempt", async () => {
    const s = await setup();
    expect(unitedPartnerIds(s.combat, s.lc)).toEqual([]);
  });
});

describe("#4077: the combatant path still works where a combatant exists", () => {
  it("with a combatant for the companion the partner is the combatant (id c-wt), as before", async () => {
    const s = await setup({ withCombatant: true });
    expect(sharingPartnerOf(s.combat, s.lc)).toBe(s.wc);
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBe("c-wt");
    expect(unitedPartnerIds(s.combat, s.lc)).toEqual(["c-wt"]);
  });
  it("a defeated combatant companion gives nothing (the token path does not resurrect it)", async () => {
    const s = await setup({ withCombatant: true });
    s.wc.isDefeated = true;
    expect(coverSharedWith(s.combat, s.fc, s.lc)).toBeNull();
  });
});
