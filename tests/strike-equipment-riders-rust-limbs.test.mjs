import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyPassiveEquipmentRiders } from "../scripts/strike-equipment-riders.mjs";

// #1051 live check: the Rust Monster's Rust text names its "antenna Strike" in
// pf2e 8.7.2, the rider only knew "tongue". Every fixture below uses the REAL
// description text of the pf2e 8.7.2 pack item, and the live Strike shape
// (label/slug/item with isMelee getters), not a hand-written stand-in.
const data = checkPf2eDataDir();
const available = data.ok === true;

const SOURCES = {
  "Rust Monster": "pathfinder-bestiary/rust-monster.json",
  Vloriak: "pathfinder-monster-core-2/vloriak.json",
  "Rusty Mae": "age-of-ashes-bestiary/book-3-tomorrow-must-burn/rusty-mae.json",
  "Ore Louse": "rage-of-elements-bestiary/ore-louse.json",
  "Rust Ooze": "outlaws-of-alkenstar-bestiary/book-1-punks-in-a-powder-keg/rust-ooze.json",
};

function packRust(creature) {
  const json = JSON.parse(readFileSync(join(data.packsDir, SOURCES[creature]), "utf8"));
  return json.items.find((i) => i.name === "Rust");
}

let rolls;
beforeEach(() => {
  rolls = [];
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.Roll = class {
    constructor(f) {
      this.formula = f;
      rolls.push(f);
    }
    async evaluate() {
      this.total = 7;
      return this;
    }
  };
  globalThis.CONFIG = { Dice: { rolls: [] } };
});

/** The live armor: Chain Mail with HP 60/60 (post data-preparation). */
function chainMail() {
  const system = { hp: { value: 60, max: 60, brokenThreshold: 30 }, hardness: 5, baseItem: "chain-mail", material: { type: null }, equipped: { carryType: "worn", handsHeld: 0 } };
  return { name: "Chain Mail", type: "armor", system, isBroken: false, isDestroyed: false, update: vi.fn(async (d) => (system.hp.value = d["system.hp.value"])) };
}

/** The attacker: the pack's Rust item as a live action item. `asCollection`
 * serves the items the way a live actor does (itemTypes.action), else a bare array. */
function attacker(creature, { asCollection = true } = {}) {
  const src = packRust(creature);
  const rust = { name: "Rust", type: "action", system: { description: { value: src.system.description.value } } };
  const actor = asCollection ? { name: creature, itemTypes: { action: [rust] } } : { name: creature, items: [rust] };
  return { actor, name: creature };
}

/** A live strike entry: label + slug + item with isMelee/isRanged getters. */
function liveStrike(label) {
  const slug = label.toLowerCase().replace(/\s+/g, "-");
  const item = {
    slug,
    name: label,
    get isMelee() {
      return true;
    },
    get isRanged() {
      return false;
    },
  };
  return { label, slug, item, type: "strike" };
}
/** The compendium shape: no item getters, name only. */
const compendiumStrike = (label) => ({ label, item: { slug: label.toLowerCase(), name: label, type: "melee" } });

const hit = (creature, strike, outcome = "success", { collection = true, trigger } = {}) => {
  const armor = chainMail();
  const ctx = trigger ? { trigger } : { strike, damageRoll: { total: 9 } };
  return applyPassiveEquipmentRiders({}, attacker(creature, { asCollection: collection }), { actor: { wornArmor: armor } }, outcome, ctx).then((lines) => ({ armor, lines }));
};

describe.skipIf(!available)("Rust names its own Strike (#1051)", () => {
  it("the Rust Monster's antenna Strike rusts the chain mail (live strike shape)", async () => {
    const { armor, lines } = await hit("Rust Monster", liveStrike("Antenna"));
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
    expect(lines[0]).toContain("Rust");
  });
  it("the same with the compendium Strike shape and a bare items array", async () => {
    const { armor } = await hit("Rust Monster", compendiumStrike("Antenna"), "success", { collection: false });
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
  });
  it("doubles on a critical hit", async () => {
    const { armor } = await hit("Rust Monster", liveStrike("Antenna"), "criticalSuccess");
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 46 });
  });
  it("the vloriak's tongue Strike still rusts", async () => {
    const { armor } = await hit("Vloriak", liveStrike("Tongue"));
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
  });
  it("the Rust Monster's other Strikes (mandibles, tail) do not rust", async () => {
    for (const label of ["Mandibles", "Tail"]) {
      const { armor } = await hit("Rust Monster", liveStrike(label));
      expect(armor.update).not.toHaveBeenCalled();
    }
  });
  it("the vloriak's claw does not rust", async () => {
    const { armor } = await hit("Vloriak", liveStrike("Claw"));
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("the vloriak does not rust with the Rust Monster's antenna", async () => {
    const { armor } = await hit("Vloriak", liveStrike("Antenna"));
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("a Disarm success rusts (Rust Monster), a miss does not", async () => {
    // #2903: worn armor is not a Disarm target; the held item is rusted instead
    const d = await hit("Rust Monster", null, "success", { trigger: "disarm" });
    expect(d.armor.update).not.toHaveBeenCalled();
    const sword = chainMail();
    sword.type = "weapon";
    sword.system.equipped = { carryType: "held", handsHeld: 1 };
    await applyPassiveEquipmentRiders({}, attacker("Rust Monster"), { actor: { items: [sword] } }, "success", { trigger: "disarm" });
    expect(sword.update).toHaveBeenCalledTimes(1);
    const m = await hit("Rust Monster", liveStrike("Antenna"), "failure");
    expect(m.armor.update).not.toHaveBeenCalled();
  });
  // Written after the code (mutation survivors): Disarm only counts where the text names it, and a text with no damage dice never fires.
  it("a Disarm success does not rust for creatures whose Rust text has no Disarm (ore louse, rust ooze)", async () => {
    for (const creature of ["Ore Louse", "Rust Ooze"]) {
      const { armor } = await hit(creature, null, "criticalSuccess", { trigger: "disarm" });
      expect(armor.update).not.toHaveBeenCalled();
    }
  });
  it("a Rust text that states no damage dice does nothing", async () => {
    const armor = chainMail();
    const rust = { name: "Rust", type: "action", system: { description: { value: "If it succeeds at an antenna Strike, metal rusts." } } };
    await applyPassiveEquipmentRiders({}, { actor: { itemTypes: { action: [rust] } } }, { actor: { wornArmor: armor } }, "success", { strike: liveStrike("Antenna") });
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("a creature without Rust is unaffected", async () => {
    const armor = chainMail();
    const bare = { actor: { name: "Ogre", itemTypes: { action: [] } } };
    await applyPassiveEquipmentRiders({}, bare, { actor: { wornArmor: armor } }, "success", { strike: liveStrike("Antenna"), damageRoll: { total: 9 } });
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("Rusty Mae's claws Strike rusts, singular or plural Strike name", async () => {
    const { armor } = await hit("Rusty Mae", liveStrike("Claw"));
    expect(armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
  });
  it("the ore louse rusts with mandibles and oxidizing spit for 3d6, not its leg", async () => {
    for (const label of ["Mandibles", "Oxidizing Spit"]) {
      rolls.length = 0;
      const { armor } = await hit("Ore Louse", liveStrike(label));
      expect(armor.update).toHaveBeenCalledTimes(1);
      expect(rolls).toContain("3d6");
    }
    const { armor } = await hit("Ore Louse", liveStrike("Leg"));
    expect(armor.update).not.toHaveBeenCalled();
  });
  it("the rust ooze rusts only on a critical hit with its pseudopod, undoubled", async () => {
    const plain = await hit("Rust Ooze", liveStrike("Pseudopod"), "success");
    expect(plain.armor.update).not.toHaveBeenCalled();
    const crit = await hit("Rust Ooze", liveStrike("Pseudopod"), "criticalSuccess");
    expect(crit.armor.update).toHaveBeenCalledWith({ "system.hp.value": 53 });
  });
});

describe("Rust held-weapon HP (#1051 live finding)", () => {
  it("a weapon at hp 0/0 (the live shape) is not a Rust target, so the chain mail is", async () => {
    const armor = chainMail();
    const system = { hp: { value: 0, max: 0 }, hardness: 0, baseItem: "longsword", material: { type: null }, equipped: { carryType: "held", handsHeld: 1 } };
    const sword = { name: "Longsword", type: "weapon", system, update: vi.fn() };
    const actor = { wornArmor: armor, items: [sword] };
    const rust = { name: "Rust", type: "action", system: { description: { value: "If it succeeds at an antenna Strike or Disarm attempt with its antenna, the rust monster deals @Damage[2d6[untyped]] damage (doubled on a critical hit) to a metal item the target is wearing or holding, ignoring its Hardness." } } };
    await applyPassiveEquipmentRiders({}, { actor: { itemTypes: { action: [rust] } } }, { actor }, "success", { strike: liveStrike("Antenna") });
    expect(sword.update).not.toHaveBeenCalled();
    expect(armor.update).toHaveBeenCalledTimes(1);
  });
});
