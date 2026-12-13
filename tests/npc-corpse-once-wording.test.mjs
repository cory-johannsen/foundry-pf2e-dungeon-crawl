import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #2028: the once-per-corpse rider of Consume Flesh in every real pf2e 8.7.2 wording ("It", "He", "She", "They", "The cultist", a name, "It can
// regain HP"), recognized and stripped before the heal is read. Fixture: the real items, one or two per wording.
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-consume-flesh-wordings.json", import.meta.url), "utf8"));
// Real items that are corpse abilities once the rider is read (their Requirements block is the standard one).
const RECOGNIZED = ["Ghastly Bear", "Falrok", "Nhakazarin", "Lyari Zinfeld", "Lyari Zinfeld (3-4)", "Ghoul Crocodile", "Ghast Outlaw"];
const real = (wording) => slice.items.filter((i) => i.wording === wording);
const byActor = (a) => slice.items.find((i) => i.actor === a);
// A live-shaped item as an Item exposes it: type action plus system.description.value (no wrapper differences the parser reads).
const live = (item) => ({ ...structuredClone(item), type: "action", id: "i1", parent: {} });
const withEffect = (item, effectHtml) => {
  const c = structuredClone(item);
  c.system.description.value = `<p><strong>Requirements</strong> The ghoul is adjacent to the corpse of a creature that died within the last hour</p><hr /><p><strong>Effect</strong> ${effectHtml}</p>`;
  return c;
};

describe("real items are recognized", () => {
  it.each(RECOGNIZED)("%s: once per corpse, 1 hour, the heal formula read (compendium and live shape)", (actor) => {
    const entry = byActor(actor);
    expect(entry, actor).toBeTruthy();
    for (const item of [entry.item, live(entry.item)]) {
      const r = parseSelfAbility(item);
      expect(r?.family, actor).toBe("selfHeal");
      expect(r.corpse, actor).toEqual({ maxAgeSeconds: 3600, oncePerCorpse: true });
      expect(r.params.formula, actor).toMatch(/^\d+d\d+$/);
    }
  });
  it("the subject of the rider is not limited to 'It': every real subject is read with the standard requirement", () => {
    const base = byActor("Ghastly Bear").item;
    for (const subject of ["It", "He", "She", "They", "The cultist", "Nhakazarin", "The ghoul"]) {
      const r = parseSelfAbility(withEffect(base, `The ghoul devours a chunk of the corpse and regains @Damage[6d6[healing]] Hit Points. ${subject} can regain Hit Points from any given corpse only once.`));
      expect(r?.corpse, subject).toEqual({ maxAgeSeconds: 3600, oncePerCorpse: true });
    }
    const hp = parseSelfAbility(withEffect(base, "The ghoul devours a chunk of the corpse and regains @Damage[6d6[healing]] Hit Points. It can regain HP from any given corpse only once."));
    expect(hp?.corpse?.oncePerCorpse).toBe(true);
  });
});

describe("the rider is exact", () => {
  const base = real("It")[0].item;
  const heal = "It devours a chunk of the corpse and regains @Damage[6d6[healing]] Hit Points.";
  it.each([
    ["only once per day", `${heal} It can regain Hit Points from any given corpse only once per day.`],
    ["no corpse named", `${heal} The goblin can regain Hit Points only once.`],
  ])("%s does not set oncePerCorpse", (_n, effect) => {
    const r = parseSelfAbility(withEffect(base, effect));
    expect(r?.corpse?.oncePerCorpse ?? false).toBe(false);
  });
  it("the rider as its own paragraph and inline are both stripped (no leftover 'only once')", () => {
    for (const effect of [`${heal} She can regain Hit Points from any given corpse only once.`, `${heal}</p><p>He can regain Hit Points from any given corpse only once.`]) {
      const r = parseSelfAbility(withEffect(base, effect));
      expect(r?.corpse, effect).toEqual({ maxAgeSeconds: 3600, oncePerCorpse: true });
    }
  });
});

describe("what stays unrecognized", () => {
  it("Ghoul Stalker (BB) (no Requirements block) is not a corpse ability; Averill Quint (raw fish) has no corpse", () => {
    expect(parseSelfAbility(real("The ghoul body")[0].item)?.corpse ?? null).toBeNull();
    for (const e of real("none")) expect(parseSelfAbility(e.item)?.corpse ?? null, e.actor).toBeNull();
  });
  it("a different requirement (an undead that was destroyed, a carried lump) or an extra effect stays unrecognized", () => {
    for (const a of ["Augrael", "Canker Cultist", "Skaveling"]) expect(parseSelfAbility(byActor(a).item)?.corpse ?? null, a).toBeNull();
  });
});
