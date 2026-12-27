import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, descriptorFromEntry, allyAreaEntryFor, LEFT_OUT } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1945: Song of the Skies (Warden of Peaks and Skies, pf2e 8.7.2) as a reviewed ally-area row. The text: "granting a boon to all allies within 60 feet ... For the
// next minute, affected allies gain Unfettered Movement, a fly speed of 60 feet, and treat creatures on the ground as Off-Guard when they are airborne." The
// linked Effect: Song of the Skies carries only BaseSpeed fly 60, so the row applies two pack effects (`effectUuids`) and one authored effect (`moduleEffect`).
// Real pack effects (live shape: duration { value, unit, expiry, sustained }, rules Array) and the real item from the slice fixture.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const raw = load("data/npc-ally-area-effects.json");
const { entries, problems } = validateAllyAreaTable(raw);
const pf2e = checkPf2eDataDir();
const skip = pf2e.missing;
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const HASH = "022a655e3de3a4";
const SONG_ID = "dZDpfgU63rXbBHpe";
const UNFETTERED_ID = "CdAyAiMGESvgNQtz";
const songItem = () => [...slice.entries, ...slice.neverOffered].find((f) => f.name === "Song of the Skies" && f.descriptionHash === HASH);
const row = () => entries.find((e) => e.name === "Song of the Skies");
const check = (e) => validateAllyAreaTable({ ...raw, entries: [e] }).problems;
const base = () => structuredClone(raw.entries.find((e) => e.name === "Dire Warning"));

describe("the validator: effectUuids, moduleEffect, durationOverride", () => {
  const withList = (extra = {}) => { const e = base(); delete e.effectUuid; return { ...e, effectUuids: [raw.entries.find((x) => x.name === "Dire Warning").effectUuid, `Compendium.pf2e.spell-effects.Item.${UNFETTERED_ID}`], ...extra }; };
  it("accepts a list of effects (bestiary and spell-effects packs), a moduleEffect and a durationOverride", () => {
    expect(check(withList())).toEqual([]);
    expect(check(withList({ durationOverride: { value: 1, unit: "minutes" } }))).toEqual([]);
    expect(check({ ...withList({ durationOverride: { value: 1, unit: "minutes" } }), moduleEffect: { name: "X", rules: [{ key: "EphemeralEffect", selectors: ["strike-attack-roll"], predicate: ["a"], uuid: "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg" }] } })).toEqual([]);
  });
  it.each([
    ["an empty list", { effectUuids: [] }, /effectUuids/],
    ["a bad uuid in the list", { effectUuids: ["Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA"] }, /effectUuids/],
    ["both forms", { effectUuid: "Compendium.pf2e.bestiary-effects.Item.Cc5WsKkbOPOzopCY" }, /both|effectUuid/],
    ["a bad duration unit", { durationOverride: { value: 1, unit: "years" } }, /durationOverride/],
    ["a non-positive duration value", { durationOverride: { value: 0, unit: "minutes" } }, /durationOverride/],
    ["a moduleEffect without a name", { moduleEffect: { rules: [] } }, /moduleEffect/],
    ["a moduleEffect rule that is not an EphemeralEffect or a toggle", { moduleEffect: { name: "X", rules: [{ key: "FlatModifier", selector: "all", value: 1 }] } }, /moduleEffect/],
    ["an EphemeralEffect without a predicate", { moduleEffect: { name: "X", rules: [{ key: "EphemeralEffect", selectors: ["strike-attack-roll"], uuid: "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg" }] } }, /moduleEffect/],
    ["a moduleEffect without a durationOverride", { moduleEffect: { name: "X", rules: [] }, durationOverride: undefined }, /durationOverride/],
    ["a moduleEffect with unknown fields", { moduleEffect: { name: "X", rules: [], hp: 5 } }, /moduleEffect/],
  ])("rejects %s", (_n, patch, re) => {
    const out = check(withList(patch)).join(" ");
    expect(out.length).toBeGreaterThan(0);
    expect(out).toMatch(re);
  });
  it("an entry needs an effect, a list, a moduleEffect or a heal", () => {
    const e = base();
    delete e.effectUuid;
    expect(check(e).join(" ")).toMatch(/effectUuid, effectUuids/);
  });
  it("a single-effectUuid entry still validates and its descriptor has no extras", () => {
    expect(check(base())).toEqual([]);
    const p = descriptorFromEntry(base()).params;
    expect(p.extraEffectUuids).toBeUndefined();
    expect(p.moduleEffect).toBeUndefined();
    expect(p.durationOverride).toBeUndefined();
  });
  it("the descriptor takes the first list effect as effectUuid and carries the rest, the authored effect and the override", () => {
    const e = withList({ durationOverride: { value: 1, unit: "minutes" } });
    const p = descriptorFromEntry(e).params;
    expect(p.effectUuid).toBe(e.effectUuids[0]);
    expect(p.extraEffectUuids).toEqual([e.effectUuids[1]]);
    expect(p.durationOverride).toEqual({ value: 1, unit: "minutes" });
  });
});

describe("the shipped row", () => {
  it("validates, matches the real item by name and hash, and carries the reviewed fields", () => {
    expect(problems).toEqual([]);
    const r = row();
    expect(r).toMatchObject({ key: "ally-area|song-of-the-skies", descriptionHash: HASH, cost: 1, distanceFeet: 60, includeSelf: false, filters: [{ type: "notDeafened" }], durationOverride: { value: 1, unit: "minutes" } });
    expect(r.effectUuids).toEqual([`Compendium.pf2e.bestiary-effects.Item.${SONG_ID}`, `Compendium.pf2e.spell-effects.Item.${UNFETTERED_ID}`]);
    expect(r.effectUuid).toBeUndefined();
    expect(r.moduleEffect.rules.map((x) => x.key).sort()).toEqual(["EphemeralEffect", "RollOption"]);
    expect(r.reviewer.length).toBeGreaterThan(60);
    expect(r.note).toMatch(/Escape/);
    expect(allyAreaEntryFor(songItem().item, entries)?.name).toBe("Song of the Skies");
    expect(descriptionHash(songItem().item.system.description.value)).toBe(HASH);
  });
  it("a changed description switches the row off", () => {
    const f = songItem();
    const changed = { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value + "<p>Extra.</p>" } } };
    expect(allyAreaEntryFor(changed, entries)).toBeNull();
  });
  it("the authored Off-Guard rule has the shape of Stance: Divine Presence's (a toggle and an EphemeralEffect on strike-attack-roll)", () => {
    const rules = row().moduleEffect.rules;
    const toggle = rules.find((x) => x.key === "RollOption");
    const eph = rules.find((x) => x.key === "EphemeralEffect");
    expect(toggle).toMatchObject({ toggleable: true });
    expect(eph).toMatchObject({ selectors: ["strike-attack-roll"], uuid: "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg", predicate: [toggle.option] });
    if (!skip) {
      const dp = pack("feat-effects/stance-divine-presence.json").system.rules;
      const dpEph = dp.find((x) => x.key === "EphemeralEffect");
      expect({ ...eph, predicate: undefined, uuid: undefined }).toEqual({ ...dpEph, predicate: undefined, uuid: undefined }); // Divine Presence names the condition by name, ours by id (#2088)
    }
  });
});

describe("LEFT_OUT", () => {
  it("no longer lists Song of the Skies; Living Shields stays, with the sharper reason", () => {
    expect(LEFT_OUT.some((l) => l.name === "Song of the Skies")).toBe(false);
    const ls = LEFT_OUT.find((l) => l.name === "Living Shields");
    expect(ls.reason).toMatch(/\+2/);
    expect(ls.reason).toMatch(/Archon's Aegis/);
    expect(ls.reason).toMatch(/redirect|rather than the ally/);
    expect(entries.some((e) => e.name === "Living Shields")).toBe(false);
    for (const l of LEFT_OUT) expect(entries.some((e) => e.name === l.name), l.name).toBe(false);
  });
});

const effectDoc = (rel, id) => {
  const d = pack(rel);
  return {
    slug: d.system.slug ?? d.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: d.name, system: { rules: d.system.rules, duration: d.system.duration },
    toObject() { return { _id: id, name: d.name, type: "effect", img: d.img, system: { rules: structuredClone(d.system.rules), duration: structuredClone(d.system.duration), slug: d.system.slug ?? null, description: { value: "" } }, flags: {} }; },
  };
};

describe.skipIf(skip)("using Song of the Skies on the real items", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
    const docs = {
      [`Compendium.pf2e.bestiary-effects.Item.${SONG_ID}`]: effectDoc("bestiary-effects/effect-song-of-the-skies.json", SONG_ID),
      [`Compendium.pf2e.spell-effects.Item.${UNFETTERED_ID}`]: effectDoc("spell-effects/spell-effect-unfettered-movement.json", UNFETTERED_ID),
    };
    globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
    setAllyAreaTable(entries);
  });
  afterEach(() => setAllyAreaTable(null));

  const creature = (id, gx, gy, { disposition = -1 } = {}) => {
    const c = makeCombatant({ id, gx, gy, disposition, actions: [] });
    c.actor.flags = {};
    c.actor.system.details = { level: { value: 5 }, languages: { value: ["common"] } };
    return c;
  };
  const docsOf = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, d]) => d);
  async function use({ allies = [], foes = [], patch = (i) => i } = {}) {
    const item = { ...patch(structuredClone(songItem().item)), id: "ab1", slug: null, uuid: "Actor.npc.Item.ab1", getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const npc = creature("npc", 1, 1);
    npc.actor.itemTypes.action = [item];
    npc.actor.items = [item];
    const combat = makeCombat(npc, [...allies, ...foes], { picks: [], actionsRemaining: 3, width: 40 });
    combat.turns = [npc, ...allies, ...foes];
    const offer = (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.name === item.name);
    const r = offer ? await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "ab1" }) : null;
    return { npc, offer, r };
  }

  it("is offered for the allies within 60 feet only (not the user, not foes, not the far ally)", async () => {
    const near = creature("near", 13, 1); // 60 ft
    const far = creature("far", 15, 1); // 70 ft
    const foe = creature("foe", 3, 2, { disposition: 1 });
    const { offer } = await use({ allies: [near, far], foes: [foe] });
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 1 });
    expect(offer.affectedIds).toEqual(["near"]);
  });
  it("gives each ally in range the fly effect, Unfettered Movement and the authored Off-Guard effect, all for 1 minute, and the others nothing", async () => {
    const a = creature("a", 3, 1);
    const b = creature("b", 7, 1);
    const far = creature("far", 15, 1);
    const foe = creature("foe", 3, 2, { disposition: 1 });
    const { r, npc } = await use({ allies: [a, b, far], foes: [foe] });
    expect(r.performed).toBe(true);
    expect(docsOf(npc)).toHaveLength(0);
    for (const c of [far, foe]) expect(docsOf(c), c.id).toHaveLength(0);
    for (const c of [a, b]) {
      const d = docsOf(c);
      expect(d.map((x) => x.name), c.id).toEqual(["Effect: Song of the Skies", "Spell Effect: Unfettered Movement", row().moduleEffect.name]);
      for (const x of d) {
        expect(x.system.duration, x.name).toMatchObject({ value: 1, unit: "minutes", sustained: false });
        expect(x.flags[MODULE_ID], x.name).toMatchObject({ agentSelfEffect: true });
      }
      expect(d[0].system.rules).toEqual([{ key: "BaseSpeed", selector: "fly", value: 60 }]);
      expect(d[1].system.rules).toEqual([{ key: "AdjustModifier", predicate: ["penalty:type:circumstance"], selector: "land-speed", suppress: true }]);
      expect(d[2].system.rules).toEqual(row().moduleEffect.rules);
    }
  });
  it("the Unfettered Movement effect's own 10-minute duration is overridden to 1 minute (the pack effect itself says 10)", () => {
    expect(effectDoc("spell-effects/spell-effect-unfettered-movement.json", UNFETTERED_ID).system.duration).toMatchObject({ unit: "minutes", value: 10 });
  });
  it("one card line names every effect and carries the Escape note", async () => {
    const a = creature("a", 3, 1);
    const { r } = await use({ allies: [a] });
    expect(r.text).toMatch(/Effect: Song of the Skies/);
    expect(r.text).toMatch(/Spell Effect: Unfettered Movement/);
    expect(r.text).toMatch(/Escape/);
    expect(r.text.split("gives").length - 1).toBe(1);
  });
  it("a second cast does not stack duplicates on an ally that already has the song", async () => {
    const a = creature("a", 3, 1);
    a.actor.itemTypes.effect = [{ slug: "effect-song-of-the-skies", name: "Effect: Song of the Skies", system: { context: { origin: { item: "Actor.npc.Item.ab1" } } }, flags: {} }];
    const { offer } = await use({ allies: [a] });
    expect(offer).toBeUndefined();
  });
  it("a linked effect that does not resolve spends nothing and gives no ally a partial song", async () => {
    const a = creature("a", 3, 1);
    const real = globalThis.fromUuid;
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid.includes(UNFETTERED_ID) ? null : real(uuid)));
    const { r } = await use({ allies: [a] });
    expect(r?.performed).toBe(false);
    expect(docsOf(a)).toHaveLength(0);
  });
  it("a changed text is not offered", async () => {
    const a = creature("a", 3, 1);
    const { offer } = await use({ allies: [a], patch: (i) => { i.system.description.value = i.system.description.value.replace("60 feet", "90 feet"); return i; } });
    expect(offer).toBeUndefined();
  });
});
