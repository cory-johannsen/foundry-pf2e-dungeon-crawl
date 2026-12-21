// #3508 (Refs #2163, #3422): a prepared caster is offered only spells that sit in a prepared slot. The live shape: the entry's
// `system.slots.slotN.prepared` is `[{ id, expended }]` (spell ids); a spell item can exist on the entry without being prepared.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { hasSpellSlotRemaining } from "../scripts/agent-candidates.mjs";

const { packsDir } = requirePf2eDataDir();
const VORDAKAI = JSON.parse(readFileSync(join(packsDir, findPack("vordakai")), "utf8"));

function findPack(name) {
  const slug = name;
  for (const d of readdirSync(packsDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = join(packsDir, d.name, `${slug}.json`);
    try { readFileSync(f); return `${d.name}/${slug}.json`; } catch { /* next */ }
  }
  throw new Error(`no pack file for ${name}`);
}

const entryOf = (doc) => doc.items.find((i) => i.type === "spellcastingEntry" && i.system.prepared?.value === "prepared" && doc.items.some((s) => s.type === "spell" && s.system.location?.value === i._id && s.system.level.value > 0));
const preparedIds = (entry) => new Set(Object.values(entry.system.slots).flatMap((sl) => (sl.prepared ?? []).map((p) => p.id)));
const spellsOf = (doc, entry) => doc.items.filter((s) => s.type === "spell" && s.system.location?.value === entry._id && s.system.level.value > 0);

describe("hasSpellSlotRemaining on a real prepared NPC (Vordakai, #3508)", () => {
  const entry = entryOf(VORDAKAI);
  const ids = preparedIds(entry);
  const spells = spellsOf(VORDAKAI, entry);
  const live = (e) => ({ ...e, system: { ...e.system, prepared: { value: "prepared" } } });

  it("the real data has both prepared and unprepared leveled spells on the entry", () => {
    expect(spells.some((s) => ids.has(s._id))).toBe(true);
    expect(spells.some((s) => !ids.has(s._id))).toBe(true);
  });

  it("every spell in a prepared slot is castable; every spell in no slot is not", () => {
    for (const s of spells) {
      const item = { id: s._id, system: { level: s.system.level, location: s.system.location } };
      expect(hasSpellSlotRemaining(item, live(entry))).toBe(ids.has(s._id));
    }
  });

  it("an expended instance is not castable (live shape: expended flag on the slot's prepared row)", () => {
    const s = spells.find((x) => ids.has(x._id));
    const e = structuredClone(entry);
    for (const sl of Object.values(e.system.slots)) for (const p of sl.prepared ?? []) if (p.id === s._id) p.expended = true;
    expect(hasSpellSlotRemaining({ id: s._id, system: { level: s.system.level, location: {} } }, live(e))).toBe(false);
  });
});

describe("shapes (#3508)", () => {
  it("a real cantrip (rank 1 in the item, `cantrip` trait, in no prepared slot) is still castable by a prepared entry", () => {
    const daze = { id: "dz", system: { level: { value: 1 }, traits: { value: ["cantrip", "enchantment"] }, location: {} } };
    expect(hasSpellSlotRemaining(daze, { system: { prepared: { value: "prepared" }, slots: { slot1: { prepared: [] } } } })).toBe(true);
    expect(hasSpellSlotRemaining({ id: "dz", isCantrip: true, system: { level: { value: 1 }, location: {} } }, { system: { prepared: { value: "prepared" }, slots: {} } })).toBe(true);
  });
  const spell = { id: "nb", system: { level: { value: 2 }, location: {} } };
  const slots = (o) => ({ system: { prepared: { value: "prepared" }, slots: o } });
  it("prepared into a HIGHER rank slot still counts", () => {
    expect(hasSpellSlotRemaining(spell, slots({ slot2: { prepared: [] }, slot3: { prepared: [{ id: "nb", expended: false }] } }))).toBe(true);
  });
  it("no slot of that rank at all and the spell nowhere prepared: not castable", () => {
    expect(hasSpellSlotRemaining(spell, slots({ slot1: { prepared: [{ id: "other" }] } }))).toBe(false);
  });
  it("controls: spontaneous, innate and focus entries are unchanged", () => {
    const sp = { system: { prepared: { value: "spontaneous" }, slots: { slot2: { value: 1, max: 3, prepared: [] } } } };
    expect(hasSpellSlotRemaining(spell, sp)).toBe(true);
    expect(hasSpellSlotRemaining(spell, { system: { prepared: { value: "innate" }, slots: {} } })).toBe(true);
    expect(hasSpellSlotRemaining(spell, { system: { prepared: { value: "focus" }, slots: {} } })).toBe(true);
    expect(hasSpellSlotRemaining(spell, { system: { prepared: { value: "spontaneous" }, slots: { slot2: { value: 0, max: 3, prepared: [] } } } })).toBe(false);
  });
});
