// #2130 Task 2/3: the Change Characters swap (items, heal, record, uses, spell entry remap, fail-closed) and the candidate / Second Act
// rules, with the REAL pf2e 8.7.2 Taljjae stat blocks served through a fake `pf2e.lost-omens-bestiary` pack and a live-shaped actor.
// Live shapes covered beside the compendium shapes: items as an EmbeddedCollection stand-in (`.contents`) AND a plain array,
// `frequency.value` present (prepared) and absent, item flags, hp Numbers. UNVERIFIED LIVE: the spell `system.location.value` remap and the
// prepared-slot id remap (the spell fixtures are the real Grandmother and Hermit spells; the live-write gate was skipped).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  changeCharacters, readRecord, markActorMaskBroken, loadStatBlockFromPack, PERSONA_FLAG, CHANGE_CHARACTERS_FLAG, executeChangeCharacters,
} from "../scripts/change-characters.mjs";
import { MODULE_ID, MASKS, PACK_ACTORS, block, taljjaeSetup, namesOf, changeFlag, itemNamed } from "./helpers/taljjae-fixture.mjs";

const [BEAST, GENERAL, GRANDMOTHER, HERMIT, HERO, NOBLEMAN, WANDERER] = MASKS;
const SHARED = PACK_ACTORS.Taljjae.items.map((i) => i.name);
const deps = (over = {}) => ({ postLine: vi.fn(async () => {}), whisperGm: vi.fn(async () => {}), ...over });
const snapshot = (s) => ({ names: namesOf(s), hp: s.actor.system.attributes.hp.value, flag: structuredClone(changeFlag(s) ?? null) });
const personaItems = (s) => s.store.contents.filter((i) => i.flags?.[MODULE_ID]?.[PERSONA_FLAG]);
afterEach(() => vi.restoreAllMocks());

describe.each([[true], [false]])("the swap (live shape %s)", (live) => {
  it("the Hero changes to the Hermit: flagged persona items replace the Hero's, shared items and effects stay", async () => {
    const s = taljjaeSetup({ persona: "Hero", live, effects: [{ name: "Effect: Probe", type: "effect" }] });
    const d = deps();
    const r = await changeCharacters(s.actor, d);
    expect(r).toMatchObject({ changed: true, mask: HERMIT, healed: 0 });
    const names = namesOf(s);
    for (const n of ["Cometfall Arrow", "Double Shot", "Longbow"]) expect(names).not.toContain(n);
    for (const n of [...SHARED, "Effect: Probe"]) expect(names).toContain(n);
    expect(personaItems(s).map((i) => i.name).sort()).toEqual(block("Hermit").items.map((i) => i.name).filter((n) => !SHARED.includes(n)).sort());
    expect(personaItems(s).every((i) => i.flags[MODULE_ID][PERSONA_FLAG] === HERMIT)).toBe(true);
    expect(changeFlag(s)).toMatchObject({ worn: HERMIT, wornThisCycle: [HERO], broken: [] });
    expect(d.postLine).toHaveBeenCalledTimes(1);
    expect(d.postLine.mock.calls[0][0]).toMatch(/Hermit/);
  });
  it("heals 25 capped at the maximum", async () => {
    for (const [hp, expected] of [[100, 125], [380, 400], [400, 400], [399, 400]]) {
      const s = taljjaeSetup({ live, hp });
      const r = await changeCharacters(s.actor, deps());
      expect(s.actor.system.attributes.hp.value, `from ${hp}`).toBe(expected);
      expect(r.healed).toBe(expected - hp);
    }
  });
  it("the plain Taljjae's first change removes nothing and adds the first mask's items", async () => {
    const s = taljjaeSetup({ persona: null, live });
    const r = await changeCharacters(s.actor, deps());
    expect(r.changed).toBe(true);
    expect(s.calls.delete).toEqual([]);
    expect(namesOf(s)).toEqual(expect.arrayContaining(SHARED));
    expect(changeFlag(s)).toMatchObject({ worn: r.mask, wornThisCycle: [] });
    expect(personaItems(s).length).toBeGreaterThan(0);
  });
  it("only the flagged persona items are removed: an unflagged item of the same name as another persona's stays", async () => {
    const s = taljjaeSetup({ persona: "Hero", live });
    await changeCharacters(s.actor, deps()); // Hero -> Hermit (the Hero's own unflagged items are removed by name)
    const stray = (await s.actor.createEmbeddedDocuments("Item", [{ name: "Claw", type: "melee", system: { traits: { value: [] } } }]))[0];
    const r = await changeCharacters(s.actor, deps());
    expect(r.changed).toBe(true);
    expect(namesOf(s)).toContain("Claw");
    expect(s.store.get(stray.id)).toBeTruthy();
    expect(namesOf(s)).not.toContain("Flexible Counterspell");
  });
  it("a spellcasting persona's spells stay attached to the re-created entry, and a prepared entry's slots name the new spell ids", async () => {
    const s = taljjaeSetup({ persona: "Hero", live });
    await changeCharacters(s.actor, deps());
    const entry = s.store.contents.find((i) => i.type === "spellcastingEntry");
    const spells = s.store.contents.filter((i) => i.type === "spell");
    expect(entry.name).toBe("Prepared Divine Spells");
    expect(spells).toHaveLength(13);
    for (const sp of spells) expect(sp.system.location.value, sp.name).toBe(entry.id);
    expect(entry.id).not.toBe(block("Hermit").items.find((i) => i.type === "spellcastingEntry")._id);
    const spellIds = new Set(spells.map((x) => x.id));
    const slots = entry.system.slots;
    const prepared = Object.values(slots).flatMap((sl) => sl.prepared ?? []);
    expect(prepared).toHaveLength(Object.values(block("Hermit").items.find((i) => i.type === "spellcastingEntry").system.slots).flatMap((sl) => sl.prepared ?? []).length);
    for (const p of prepared) expect(spellIds.has(p.id), p.id).toBe(true);
    const byId = new Map(spells.map((x) => [x.id, x.name]));
    const orig = block("Hermit");
    const origById = new Map(orig.items.filter((i) => i.type === "spell").map((x) => [x._id, x.name]));
    const origEntry = orig.items.find((i) => i.type === "spellcastingEntry");
    for (const [k, sl] of Object.entries(origEntry.system.slots)) expect((slots[k].prepared ?? []).map((p) => byId.get(p.id))).toEqual((sl.prepared ?? []).map((p) => origById.get(p.id)));
  });
  it("a spontaneous persona's spells stay attached to its entry (Grandmother)", async () => {
    const s = taljjaeSetup({ persona: "Hero", live, flags: { [MODULE_ID]: { [CHANGE_CHARACTERS_FLAG]: { worn: HERO, wornThisCycle: [BEAST, GENERAL, HERMIT, NOBLEMAN, WANDERER], broken: [], uses: {} } } } });
    const r = await changeCharacters(s.actor, deps());
    expect(r.mask).toBe(GRANDMOTHER);
    const entry = s.store.contents.find((i) => i.type === "spellcastingEntry");
    const spells = s.store.contents.filter((i) => i.type === "spell");
    expect(spells).toHaveLength(11);
    for (const sp of spells) expect(sp.system.location.value).toBe(entry.id);
  });
  it("a limited-use count survives a swap out and back (Masterful Engagement), and a spent spontaneous slot too", async () => {
    const s = taljjaeSetup({ persona: "General", live });
    itemNamed(s, "Masterful Engagement").system.frequency.value = 0;
    await changeCharacters(s.actor, deps({ choose: () => GRANDMOTHER })); // General -> Grandmother
    expect(changeFlag(s).uses).toEqual({ "Masterful Engagement": 0 });
    const entry = s.store.contents.find((i) => i.type === "spellcastingEntry");
    entry.system.slots.slot9.value = 2;
    await changeCharacters(s.actor, deps({ choose: () => NOBLEMAN })); // Grandmother -> Nobleman (the spent slots are saved)
    s.flags[MODULE_ID][CHANGE_CHARACTERS_FLAG].wornThisCycle = []; // the cycle completed meanwhile
    await changeCharacters(s.actor, deps({ choose: () => GENERAL }));
    expect(itemNamed(s, "Masterful Engagement").system.frequency.value).toBe(0);
    s.flags[MODULE_ID][CHANGE_CHARACTERS_FLAG].wornThisCycle = [];
    await changeCharacters(s.actor, deps({ choose: () => GRANDMOTHER }));
    expect(s.store.contents.find((i) => i.type === "spellcastingEntry").system.slots.slot9.value).toBe(2);
    expect(s.store.contents.find((i) => i.type === "spellcastingEntry").system.slots.slot8.value).toBe(3);
  });
  it("a spent prepared slot comes back spent on the new spell ids", async () => {
    const s = taljjaeSetup({ persona: "Hero", live });
    await changeCharacters(s.actor, deps()); // -> Hermit
    let entry = s.store.contents.find((i) => i.type === "spellcastingEntry");
    entry.system.slots.slot9.prepared[2].expended = true;
    const spent = s.store.get(entry.system.slots.slot9.prepared[2].id).name;
    await changeCharacters(s.actor, deps({ choose: () => NOBLEMAN }));
    s.flags[MODULE_ID][CHANGE_CHARACTERS_FLAG].wornThisCycle = [];
    await changeCharacters(s.actor, deps({ choose: () => HERMIT }));
    entry = s.store.contents.find((i) => i.type === "spellcastingEntry");
    const p = entry.system.slots.slot9.prepared;
    expect(p[2].expended).toBe(true);
    expect(s.store.get(p[2].id).name).toBe(spent);
    expect(p[0].expended).toBeFalsy();
  });
  it("never repeats a worn mask until every unbroken mask has been worn, then the cycle restarts", async () => {
    const s = taljjaeSetup({ persona: "Hero", live });
    const seen = [HERO];
    for (let n = 0; n < 6; n += 1) {
      const r = await changeCharacters(s.actor, deps());
      expect(seen).not.toContain(r.mask);
      seen.push(r.mask);
    }
    expect(new Set(seen).size).toBe(7);
    const again = await changeCharacters(s.actor, deps());
    expect(again.changed).toBe(true);
    expect(again.mask).not.toBe(seen.at(-1));
    expect(changeFlag(s).wornThisCycle).toEqual([]);
  });
  it("broken masks in the record are never chosen; nothing available changes nothing and writes nothing", async () => {
    const s = taljjaeSetup({ live, flags: { [MODULE_ID]: { [CHANGE_CHARACTERS_FLAG]: { worn: HERO, wornThisCycle: [], broken: [HERMIT, GRANDMOTHER], uses: {} } } } });
    const r = await changeCharacters(s.actor, deps());
    expect([HERMIT, GRANDMOTHER]).not.toContain(r.mask);
    const none = taljjaeSetup({ live, flags: { [MODULE_ID]: { [CHANGE_CHARACTERS_FLAG]: { worn: HERO, wornThisCycle: [], broken: MASKS.filter((m) => m !== HERO), uses: {} } } } });
    const before = snapshot(none);
    const d = deps();
    const rn = await changeCharacters(none.actor, d);
    expect(rn).toMatchObject({ changed: false });
    expect(rn.reason).toMatch(/mask/i);
    expect(snapshot(none)).toEqual(before);
    expect(none.calls.create).toEqual([]);
    expect(none.calls.actorUpdate).toEqual([]);
  });
  it("a renamed actor's starting mask is the persona whose own items it holds", async () => {
    const s = taljjaeSetup({ persona: "Beast", live });
    s.actor.name = "The Dancer";
    await changeCharacters(s.actor, deps());
    for (const n of ["Jaws", "Claw", "Rend", "Knockdown"]) expect(namesOf(s)).not.toContain(n);
    expect(changeFlag(s).wornThisCycle).toEqual([BEAST]);
  });
});

describe("failure is no partial change (fail closed) with a GM note", () => {
  const cases = [
    ["creating the spellcasting entry fails", { failCreateAt: 0 }, "Hero"],
    ["creating the new items fails", { failCreateAt: 1 }, "Hero"],
    ["remapping the prepared slots fails", { failUpdate: true }, "Hero"],
    ["deleting the old items fails", { failDelete: true }, "Hero"],
    ["writing the record fails", { failSetFlag: true }, "Hero"],
  ];
  it.each(cases)("%s", async (_n, opts, persona) => {
    const s = taljjaeSetup({ persona, hp: 100, ...opts });
    const before = snapshot(s);
    const d = deps();
    const r = await changeCharacters(s.actor, d);
    expect(r.changed).toBe(false);
    expect(r.reason).toBeTruthy();
    expect(snapshot(s)).toEqual(before);
    expect(d.whisperGm).toHaveBeenCalledTimes(1);
    expect(d.postLine).not.toHaveBeenCalled();
  });
  it("a persona that cannot be loaded, a missing plain block, or no pack changes nothing", async () => {
    for (const opts of [{ packOptions: { loadFails: ["Taljjae (The Hermit)"] } }, { packOptions: { missing: ["Taljjae"] } }, { withPack: false }]) {
      const s = taljjaeSetup({ hp: 100, ...opts });
      if (!opts.withPack && opts.withPack !== undefined) globalThis.game.packs = { get: () => undefined };
      const before = snapshot(s);
      const d = deps();
      const r = await changeCharacters(s.actor, d);
      expect(r.changed, JSON.stringify(opts)).toBe(false);
      expect(snapshot(s)).toEqual(before);
      expect(d.whisperGm).toHaveBeenCalled();
    }
  });
  it("a failure after the new items were created removes them again", async () => {
    const s = taljjaeSetup({ hp: 100, failDelete: true });
    const before = namesOf(s);
    await changeCharacters(s.actor, deps());
    expect(namesOf(s)).toEqual(before);
    expect(s.calls.create.length).toBeGreaterThan(0);
  });
});

describe("the record and the pack read", () => {
  it("readRecord returns a normalized record for the actor's flag, or a fresh one built from the starting mask", () => {
    const s = taljjaeSetup({ persona: "Hero" });
    expect(readRecord(s.actor)).toEqual({ worn: HERO, wornThisCycle: [], broken: [], uses: {}, slots: {} });
    const t = taljjaeSetup({ persona: "Hero", flags: { [MODULE_ID]: { [CHANGE_CHARACTERS_FLAG]: { worn: HERMIT, wornThisCycle: [HERO, "junk"], broken: "bad" } } } });
    expect(readRecord(t.actor)).toEqual({ worn: HERMIT, wornThisCycle: [HERO], broken: [], uses: {}, slots: {} });
  });
  it("markActorMaskBroken records a broken mask once", async () => {
    const s = taljjaeSetup({ persona: "Hero" });
    await markActorMaskBroken(s.actor, NOBLEMAN);
    await markActorMaskBroken(s.actor, NOBLEMAN);
    expect(changeFlag(s).broken).toEqual([NOBLEMAN]);
    expect(changeFlag(s).worn).toBe(HERO);
    expect(s.calls.setFlag).toHaveLength(1); // the second call found it already recorded and wrote nothing
  });
  it("loadStatBlockFromPack finds the stat block by name and returns plain item sources; an unknown name throws", async () => {
    taljjaeSetup();
    const items = await loadStatBlockFromPack("Taljjae (The Hero)");
    expect(items.map((i) => i.name)).toEqual(block("Hero").items.map((i) => i.name));
    expect(items[0]._id).toBeTruthy();
    await expect(loadStatBlockFromPack("Nobody")).rejects.toThrow();
  });
});

describe("executeChangeCharacters re-checks everything at execution (defense in depth behind the offer)", () => {
  const core = (recharged) => ({
    isAbilityRecharged: vi.fn(() => recharged), setAbilityRecharge: vi.fn(async () => {}), actionItemSlug: (i) => i.slug ?? "change-characters",
    featGatingTraits: () => ["stance"], postPublicChat: vi.fn(async () => {}), whisperGmContent: vi.fn(async () => {}),
  });
  const run = (s, c) => executeChangeCharacters(s.combat, s.taljjae, itemNamed(s, "Change Characters"), {}, c);
  it("a recharging ability changes nothing and records nothing", async () => {
    const s = taljjaeSetup({ hp: 100 });
    const c = core(false);
    expect(await run(s, c)).toEqual({ performed: false });
    expect(namesOf(s)).toContain("Longbow");
    expect(c.setAbilityRecharge).not.toHaveBeenCalled();
  });
  it("a ready ability changes characters and records the one-round recharge once", async () => {
    const s = taljjaeSetup({ hp: 100 });
    const c = core(true);
    const r = await run(s, c);
    expect(r).toMatchObject({ performed: true, healed: 25, tone: "success" });
    expect(c.setAbilityRecharge).toHaveBeenCalledTimes(1);
    expect(c.setAbilityRecharge.mock.calls[0].slice(2)).toEqual(["change-characters", "1"]);
  });
  it("no mask available, or a changed text, changes nothing", async () => {
    const none = taljjaeSetup({ flags: { [MODULE_ID]: { [CHANGE_CHARACTERS_FLAG]: { worn: HERO, wornThisCycle: [], broken: MASKS.filter((m) => m !== HERO), uses: {} } } } });
    expect(await run(none, core(true))).toEqual({ performed: false });
    const changed = taljjaeSetup({ hp: 100, itemMutate: (docs) => { docs.find((d) => d.name === "Change Characters").system.description.value += "<p>x</p>"; } });
    expect(await run(changed, core(true))).toEqual({ performed: false });
    expect(namesOf(changed)).toContain("Longbow");
  });
  it("a swap that fails reports nothing performed and records no recharge", async () => {
    const s = taljjaeSetup({ hp: 100, failCreateAt: 0 });
    const c = core(true);
    expect(await run(s, c)).toEqual({ performed: false });
    expect(c.setAbilityRecharge).not.toHaveBeenCalled();
  });
});
