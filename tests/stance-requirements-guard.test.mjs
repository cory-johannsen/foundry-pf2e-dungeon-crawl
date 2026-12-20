import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { handleStanceEffectCreated } from "../scripts/stance-guard.mjs";
import { NOT_ENFORCEABLE_STANCES } from "../scripts/stance-requirements.mjs";

// #3124: the stance guard checks the feat's own Requirements before its duplicate / replace logic. Fixtures: the REAL feats (pack JSON) in
// the live shape (`slug` derived from the name, `context.origin.item` the feat's uuid, itemTypes lists, wornArmor, held weapons with
// `equipped.handsHeld`), the shipped table, and a stance effect carrying the stance trait.
const { packsDir } = requirePf2eDataDir();
const root = new URL("..", import.meta.url).pathname;
const read = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const table = JSON.parse(readFileSync(join(root, "data/stance-requirements.json"), "utf8")).entries;
const fixture = JSON.parse(readFileSync(join(root, "tests/fixtures/stance-requirements-feats.json"), "utf8"));

const featOf = (slug) => {
  const f = fixture.find((x) => x.slug === slug) ?? { type: "feat", file: `feats/class/monk/level-1/${slug}.json` }; // a stance with no Requirements line is not in the fixture
  const raw = read(f.file);
  return { id: `feat-${slug}`, type: f.type, name: raw.name, slug, system: structuredClone(raw.system) };
};
let seq = 0;
const effectFor = (feat, over = {}) => ({
  id: `eff${++seq}`, type: "effect", name: `Stance: ${feat.name}`, slug: `stance-${feat.slug}`, flags: {},
  system: { traits: { rarity: "common", value: ["stance"] }, context: { origin: { item: `Actor.a1.Item.${feat.id}`, actor: "Actor.a1" } } }, ...over,
});
const weapon = (file, hands = 1) => ({ type: "weapon", slug: file, system: { ...structuredClone(read(`equipment/${file}.json`).system), equipped: { carryType: "held", handsHeld: hands } } });
const chain = { type: "armor", slug: "chain-mail", system: { category: "medium", equipped: { carryType: "worn", inSlot: true } } };

function actorWith({ feats = [], effects = [], worn = null, weapons = [], readable = true, elevation = 0 } = {}) {
  const featItems = feats.filter((f) => f.type === "feat");
  const actionItems = feats.filter((f) => f.type === "action");
  const actor = {
    id: "a1", isOwner: true,
    itemTypes: { effect: [...effects], feat: featItems, action: actionItems, weapon: weapons, shield: [], armor: worn ? [worn] : [], equipment: [] },
    conditions: [], system: { traits: { value: ["humanoid"] } },
    getActiveTokens: () => [{ document: { elevation, movementAction: "walk" } }],
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }),
  };
  if (readable) actor.wornArmor = worn;
  else actor.itemTypes.armor = undefined;
  for (const e of effects) e.parent = actor;
  return actor;
}
const originOf = (actor) => (uuid) => [...actor.itemTypes.feat, ...actor.itemTypes.action].find((f) => f.id === String(uuid).split(".").pop()) ?? null;
async function enter(actor, effect, extra = {}) {
  effect.parent = actor;
  if (!actor.itemTypes.effect.includes(effect)) actor.itemTypes.effect.push(effect);
  const post = vi.fn();
  const result = await handleStanceEffectCreated(effect, "u1", { currentUserId: "u1", post, originOf: originOf(actor), table, ...extra });
  return { result, post };
}
const deleted = (actor) => actor.deleteEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);

describe("a failing Requirement refuses the stance", () => {
  it("Crane Stance in armor: the new effect is deleted, one whisper in the stated form, nothing else ends", async () => {
    const crane = featOf("crane-stance"), dragon = featOf("dragon-stance");
    const dragonEff = effectFor(dragon);
    const a = actorWith({ feats: [crane, dragon], effects: [dragonEff], worn: chain });
    const eff = effectFor(crane);
    const { result, post } = await enter(a, eff);
    expect(result).toBe("refused");
    expect(deleted(a)).toContain(eff.id);
    expect(deleted(a)).not.toContain(dragonEff.id);
    expect(a.itemTypes.effect).toContain(dragonEff);
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][0]).toBe("<p>Crane Stance needs you unarmored, but you are wearing armor, so the stance was not entered.</p>");
  });
  it("a shield stance with no shield, a weapon stance with the wrong weapon, a trait stance and a condition stance refuse with their own facts", async () => {
    const cases = [
      ["everstand-stance", {}, "Everstand Stance needs you wielding a shield, but you are not wielding a shield"],
      ["lunging-stance", { weapons: [weapon("shortbow", 2)] }, "Lunging Stance needs you wielding a melee weapon, but the weapon you are wielding does not qualify"],
      ["multishot-stance", { weapons: [weapon("longsword")] }, "Multishot Stance needs you wielding a ranged weapon with reload 0, but the weapon you are wielding does not qualify"],
      ["tenacious-stance", {}, "Tenacious Stance needs you wearing armor, but you are not wearing armor"],
    ];
    for (const [slug, over, text] of cases) {
      const feat = featOf(slug);
      const a = actorWith({ feats: [feat], ...over });
      const { result, post } = await enter(a, effectFor(feat));
      expect(result, slug).toBe("refused");
      expect(post.mock.calls[0][0], slug).toBe(`<p>${text}, so the stance was not entered.</p>`);
    }
  });
  it("the refusal comes before the replace logic: a refused stance never ends the stance you are in", async () => {
    const crane = featOf("crane-stance"), tiger = featOf("tiger-stance");
    const tigerEff = effectFor(tiger);
    const a = actorWith({ feats: [crane, tiger], effects: [tigerEff], worn: chain });
    const { result } = await enter(a, effectFor(crane));
    expect(result).toBe("refused");
    expect(a.itemTypes.effect).toContain(tigerEff);
  });
  it("the companion effect keyed to the refused stance is removed with it", async () => {
    const crane = featOf("crane-stance");
    const a = actorWith({ feats: [crane], worn: chain });
    const eff = effectFor(crane);
    a.itemTypes.effect.push({ id: "comp1", type: "effect", slug: "effect-mountain-stance-forced-movement", flags: { "pf2e-dungeon-crawl": { mountainStanceCompanion: { stanceEffectId: eff.id } } } });
    await enter(a, eff);
    expect(deleted(a)).toEqual(expect.arrayContaining([eff.id, "comp1"]));
  });
  it("an action-type stance (Bullet Dancer Stance) resolves through the actor's action list", async () => {
    const bullet = featOf("bullet-dancer-stance");
    expect(bullet.type).toBe("action");
    const a = actorWith({ feats: [bullet], worn: chain, weapons: [weapon("hand-cannon")] });
    const { result, post } = await enter(a, effectFor(bullet));
    expect(result).toBe("refused");
    expect(post.mock.calls[0][0]).toMatch(/^<p>Bullet Dancer Stance needs you unarmored and wielding a simple firearm or simple combination weapon, but you are wearing armor, so/);
  });
  it("an origin that is only an index entry (name, no description) resolves to the actor's action by its slug", async () => {
    const bullet = featOf("bullet-dancer-stance");
    const a = actorWith({ feats: [bullet], worn: chain, weapons: [weapon("hand-cannon")] });
    const { result } = await enter(a, effectFor(bullet), { originOf: () => ({ name: "Bullet Dancer Stance" }) });
    expect(result).toBe("refused");
  });
  it("an effect with no origin is matched to the feat by its own slug (stance-<feat slug>)", async () => {
    const crane = featOf("crane-stance");
    const a = actorWith({ feats: [crane], worn: chain });
    const eff = effectFor(crane);
    eff.system.context = {};
    expect((await enter(a, eff)).result).toBe("refused");
  });
  it("Dueling Dance (Fighter) and (Swashbuckler) each refuse under their own name and requirement", async () => {
    for (const [slug, name, need] of [["dueling-dance-fighter", "Dueling Dance (Fighter)", "holding nothing else in your hands"], ["dueling-dance-swashbuckler", "Dueling Dance (Swashbuckler)", "with your other hand or hands free"]]) {
      const feat = featOf(slug);
      const a = actorWith({ feats: [feat], weapons: [weapon("longsword"), weapon("dagger")] });
      const { result, post } = await enter(a, effectFor(feat));
      expect(result, slug).toBe("refused");
      expect(post.mock.calls[0][0], slug).toContain(`${name} needs you wielding`);
      expect(post.mock.calls[0][0], slug).toContain(need);
    }
  });
});

describe("a stance whose Requirement holds, is unchecked, or cannot be read is entered", () => {
  it("Crane Stance unarmored enters (nothing deleted, no whisper)", async () => {
    const crane = featOf("crane-stance");
    const a = actorWith({ feats: [crane] });
    const { result, post } = await enter(a, effectFor(crane));
    expect(result).toBe("none");
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it("a stance with no table entry is allowed unchecked even in armor", async () => {
    const gorilla = featOf("gorilla-stance");
    expect(table.some((e) => e.featSlug === "gorilla-stance")).toBe(false);
    const a = actorWith({ feats: [gorilla], worn: chain });
    const { result } = await enter(a, effectFor(gorilla));
    expect(result).toBe("none");
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a feat whose text has drifted from the pinned hash is allowed unchecked", async () => {
    const crane = featOf("crane-stance");
    crane.system.description.value = crane.system.description.value.replace("You are unarmored", "You are armored");
    const a = actorWith({ feats: [crane], worn: chain });
    const { result, post } = await enter(a, effectFor(crane));
    expect(result).toBe("none");
    expect(post).not.toHaveBeenCalled();
  });
  it("an unreadable value allows the stance and puts the check-by-hand note on a whisper", async () => {
    const crane = featOf("crane-stance");
    const a = actorWith({ feats: [crane], readable: false });
    const { result, post } = await enter(a, effectFor(crane));
    expect(result).toBe("none");
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][0]).toBe("<p>Crane Stance needs you unarmored: that could not be read, check it by hand.</p>");
  });
  it("the seven not-enforceable stances are never refused, in armor or bare-handed", async () => {
    for (const s of NOT_ENFORCEABLE_STANCES) {
      const feat = featOf(s.slug);
      const a = actorWith({ feats: [feat], worn: chain });
      const { result, post } = await enter(a, effectFor(feat));
      expect(result, s.slug).toBe("none");
      expect(a.deleteEmbeddedDocuments, s.slug).not.toHaveBeenCalled();
      expect(post, s.slug).not.toHaveBeenCalled();
    }
  });
  it("an effect whose origin cannot be resolved to a feat on the actor is allowed (no feat, no check), except Mountain Stance's effect slug", async () => {
    const crane = featOf("crane-stance");
    const a = actorWith({ feats: [], worn: chain });
    const { result } = await enter(a, effectFor(crane));
    expect(result).toBe("none");
  });
  it("a passing stance still ends the stance you are in", async () => {
    const crane = featOf("crane-stance"), tiger = featOf("tiger-stance");
    const tigerEff = effectFor(tiger);
    const a = actorWith({ feats: [crane, tiger], effects: [tigerEff] });
    const { result } = await enter(a, effectFor(crane));
    expect(result).toBe("replaced");
    expect(deleted(a)).toEqual([tigerEff.id]);
  });
});

describe("Mountain Stance behaves as before, through its table row", () => {
  it("with no Mountain feat on the actor the effect slug still applies its row", async () => {
    const mountain = featOf("mountain-stance");
    const a = actorWith({ feats: [], worn: chain });
    expect((await enter(a, effectFor(mountain))).result).toBe("refused");
  });
  it("an unreadable token is allowed and the guard posts nothing (the card note is the card handler's)", async () => {
    const mountain = featOf("mountain-stance");
    const a = actorWith({ feats: [mountain] });
    a.getActiveTokens = () => [];
    const { result, post } = await enter(a, effectFor(mountain));
    expect(result).toBe("none");
    expect(post).not.toHaveBeenCalled();
  });
  it("refused in armor with its own wording and the grounded half", async () => {
    const mountain = featOf("mountain-stance");
    const a = actorWith({ feats: [mountain], worn: chain, elevation: 0 });
    const { result, post } = await enter(a, effectFor(mountain));
    expect(result).toBe("refused");
    expect(post.mock.calls[0][0]).toMatch(/Mountain Stance requires you to be unarmored and touching the ground \(.*wearing armor.*\), so the stance was not entered/);
  });
  it("refused when airborne, entered when unarmored and grounded; with the table not loaded its own row still applies", async () => {
    const mountain = featOf("mountain-stance");
    const high = actorWith({ feats: [mountain], elevation: 10 });
    expect((await enter(high, effectFor(mountain))).result).toBe("refused");
    const ok = actorWith({ feats: [mountain] });
    expect((await enter(ok, effectFor(mountain))).result).toBe("none");
    const armored = actorWith({ feats: [mountain], worn: chain });
    expect((await enter(armored, effectFor(mountain), { table: undefined })).result).toBe("refused");
  });
});
