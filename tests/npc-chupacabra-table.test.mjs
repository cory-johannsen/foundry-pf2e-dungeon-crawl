import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2739: the Suck Blood (Chupacabra, Amphibious Chupacabra, Winged Chupacabra) and Chupar (False Devil) entries of the blood-drain table, pinned per item
// by descriptionHash through the real matcher, in the plain compendium shape (the committed fixture, the pf2e 8.7.2 items) and against the pinned data checkout.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const FIXTURE = load("tests/fixtures/npc-chupacabra-8.7.2.json");
const { entries, problems } = validateGrabSaveTable(raw);
const SUCK = "1213d56b4d56cd", CHUPAR = "068bdbfa36fbbb";
const quick = entries.filter((e) => e.quickenedMinute);
const itemOf = (hash) => { const f = FIXTURE.items.find((i) => i.hash === hash); return { type: f.type, name: f.name, system: structuredClone(f.system) }; };
const run = (e) => validateGrabSaveTable({ version: 1, entries: [e] }).problems.join("|");

describe("the two Quickened-minute entries", () => {
  it("the table validates against its schema and the runtime validator, and holds exactly the two entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-grab-save-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(quick.map((e) => e.descriptionHash).sort()).toEqual([CHUPAR, SUCK].sort());
    for (const e of quick) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it.each([[SUCK, "Suck Blood", "grab-save|suck-blood-1213d5"], [CHUPAR, "Chupar", "grab-save|chupar-068bdb"]])("%s -> %s: its real item matches exactly this entry", (hash, name, key) => {
    const found = grabSaveEntryFor(itemOf(hash), entries);
    expect(found).toMatchObject({ key, ability: "bloodDrain", name, requires: "heldGrabbed", untilHealed: { conditionSlug: "drained", value: 1, when: "always" }, quickenedMinute: { restrictTo: ["strike", "stride"], minutes: 1 } });
    for (const k of ["save", "dc", "damage", "tempHp", "selfHeal", "condition"]) expect(found, k).not.toHaveProperty(k);
  });
  it("the three chupacabras share one text, and the False Devil's Chupar is the other", () => {
    expect(FIXTURE.items.filter((i) => i.hash === SUCK).map((i) => i.actor).sort()).toEqual(["Chupacabra", "Winged Chupacabra"]);
    expect(FIXTURE.items.filter((i) => i.hash === CHUPAR).map((i) => i.actor)).toEqual(["False Devil"]);
  });
  it("a changed word, a changed duration or another name drops the entry", () => {
    for (const hash of [SUCK, CHUPAR]) {
      const item = itemOf(hash);
      const text = item.system.description.value;
      const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
      expect(grabSaveEntryFor(withText(text.replace("1 minute", "1 round")), entries), `${hash} duration`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("Strike and Stride", "Strike and Step")), entries), `${hash} restriction`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("Grabbed", "Restrained")), entries), `${hash} requirement`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, entries), `${hash} name`).toBeNull();
    }
  });
  it("the Giant Flea and Flea Swarm Suck Blood (a different text) are not entries", () => {
    const entry = (name) => entries.find((e) => e.name === name && e.quickenedMinute);
    expect(entry("Suck Blood").descriptionHash).toBe(SUCK);
    expect(entries.filter((e) => e.name === "Suck Blood" && e.descriptionHash !== SUCK)).toEqual([]);
    expect(grabSaveEntryFor({ name: "Suck Blood", system: { description: { value: "<p>flea text</p>" } } }, entries)).toBeNull();
  });
  it("neither is on the left-out list any more", () => {
    expect(BLOOD_DRAIN_LEFT_OUT.map((x) => x.hash)).not.toContain(SUCK);
    expect(BLOOD_DRAIN_LEFT_OUT.map((x) => x.hash)).not.toContain(CHUPAR);
  });
  it("the offer line names Drained until healed and the Quickened minute", () => {
    for (const e of quick) expect(describeGrabSaveOffer(e, "Hero")).toMatch(/Hero.*Drained 1 until it is healed.*Quickened for 1 minute.*Strike or Stride only/);
  });
  it("every entry says what the module does not model", () => {
    for (const e of quick) expect(e.limitations.join(" "), e.key).toMatch(/another source.*not stack|restricted Quickened/);
  });
});

describe("validation of quickenedMinute", () => {
  const good = () => structuredClone(quick[0]);
  it("accepts the shipped shape", () => expect(run(good())).toBe(""));
  it.each([
    ["other restrictTo kinds", (e) => { e.quickenedMinute.restrictTo = ["strike", "stride", "cast"]; }],
    ["a changed second restrictTo kind", (e) => { e.quickenedMinute.restrictTo = ["strike", "cast"]; }],
    ["a changed first restrictTo kind", (e) => { e.quickenedMinute.restrictTo = ["cast", "stride"]; }],
    ["a single restrictTo kind", (e) => { e.quickenedMinute.restrictTo = ["strike"]; }],
    ["reversed restrictTo", (e) => { e.quickenedMinute.restrictTo = ["stride", "strike"]; }],
    ["10 minutes", (e) => { e.quickenedMinute.minutes = 10; }],
    ["an unknown field", (e) => { e.quickenedMinute.rounds = 1; }],
    ["a non-object", (e) => { e.quickenedMinute = true; }],
    ["a damage beside it", (e) => { e.damage = { formula: "1d4", type: "piercing" }; }],
    ["a save beside it", (e) => { e.save = "fortitude"; e.dc = 20; }],
    ["tempHp beside it", (e) => { e.tempHp = { when: "always" }; }],
    ["a requires other than heldGrabbed", (e) => { e.requires = "heldGrabbedOrRestrained"; }],
    ["until healed only on damage", (e) => { e.untilHealed.when = "damaged"; }],
  ])("rejects %s", (_n, mutate) => { const e = good(); mutate(e); expect(run(e)).not.toBe(""); });
  it("rejects the field on another ability", () => {
    const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot"));
    e.quickenedMinute = { restrictTo: ["strike", "stride"], minutes: 1 };
    expect(run(e)).toMatch(/quickenedMinute is only for bloodDrain/);
  });
  it("rejects the field on a different bloodDrain (one with damage)", () => {
    const e = structuredClone(raw.entries.find((x) => x.ability === "bloodDrain" && x.damage && !x.quickenedMinute));
    e.quickenedMinute = { restrictTo: ["strike", "stride"], minutes: 1 };
    expect(run(e)).toMatch(/quickenedMinute/);
  });
});

describe("the offer: against a creature held Grabbed, and not while its own Quickened lasts", () => {
  const entry = () => entries.find((e) => e.descriptionHash === SUCK);
  const mk = (id) => ({ id, actor: { name: id }, isDefeated: false });
  const combatant = { id: "chupa", actor: { itemTypes: { effect: [] } } };
  const deps = (over = {}) => ({ heldIds: () => ["pc"], hasCondition: (_a, slug) => slug === "grabbed", inReach: () => true, ...over });
  const offered = (c, d, pool = [mk("pc"), mk("pc2")]) => grabSaveTargets({ combatant: c, entry: entry(), pool, deps: d }).map((t) => t.id);
  it("offers the held, Grabbed creature and not another in reach", () => expect(offered(combatant, deps())).toEqual(["pc"]));
  it("does not offer a Restrained-only creature, one held by another, or a held one that lost Grabbed", () => {
    expect(offered(combatant, deps({ hasCondition: (_a, slug) => slug === "restrained" }))).toEqual([]);
    expect(offered(combatant, deps({ heldIds: () => [] }))).toEqual([]);
    expect(offered(combatant, deps({ hasCondition: () => false }))).toEqual([]);
  });
  it("does not offer it while the user carries its own quickened effect (itemTypes.effect Array), and offers it again once the effect is gone", () => {
    const effect = { flags: { "pf2e-dungeon-crawl": { quickenedBy: entry().key } } };
    const quickened = { id: "chupa", actor: { itemTypes: { effect: [effect] } } };
    expect(offered(quickened, deps())).toEqual([]);
    expect(offered({ id: "chupa", actor: { itemTypes: { effect: [] } } }, deps())).toEqual(["pc"]);
  });
  it("a Collection (Map) of effects counts, another ability's key does not, and the other chupacabra entry's effect does not block this one", () => {
    const own = { id: "chupa", actor: { items: new Map([["e", { flags: { "pf2e-dungeon-crawl": { quickenedBy: entry().key } } }]]) } };
    expect(offered(own, deps())).toEqual([]);
    const other = { id: "chupa", actor: { itemTypes: { effect: [{ flags: { "pf2e-dungeon-crawl": { quickenedBy: "grab-save|chupar-068bdb" } } }] } } };
    expect(offered(other, deps())).toEqual(["pc"]);
  });
  it("a creature with no readable actor is still handled (null actor offers, never throws)", () => {
    expect(() => offered({ id: "chupa", actor: null }, deps())).not.toThrow();
  });
});

describe("the packs", () => {
  it.skipIf(!checkPf2eDataDir().ok)("the fixture's items are the packs' own texts, and every Suck Blood / Chupar with this text is an entry", () => {
    const real = bloodDrainPackItems();
    for (const f of FIXTURE.items) expect(real.find((r) => r.hash === f.hash && r.name === f.name)?.item.system.description.value, f.hash).toBe(f.system.description.value);
    for (const hash of [SUCK, CHUPAR]) {
      const r = real.find((x) => x.hash === hash);
      expect(grabSaveEntryFor(r.item, entries)?.descriptionHash, `${r.name} (${r.actors})`).toBe(hash);
    }
    const flea = real.filter((r) => r.name === "Suck Blood" && r.hash !== SUCK);
    expect(flea.length).toBeGreaterThan(0);
    for (const r of flea) expect(grabSaveEntryFor(r.item, entries), `${r.name} (${r.actors})`).toBeNull();
  });
});
