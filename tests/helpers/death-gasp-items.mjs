// #1932: item doubles for the Death Gasp suspend/restore tests. Condition bases come from the real pf2e
// 8.7.2 pack JSON (conditions/*.json) when the data checkout is present, so field names are the system's own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const data = checkPf2eDataDir();
const clone = (v) => JSON.parse(JSON.stringify(v));

function packJson(pack, file) {
  return JSON.parse(readFileSync(join(data.packsDir, pack, file), "utf8"));
}

let seq = 0;
/** An embedded item double: `toObject()` is the stored source; `remainingDuration` reads `start`/`duration` against `now()`. */
export function makeItem(source, { now = () => 0 } = {}) {
  const src = clone(source);
  src._id ??= `i${++seq}`.padEnd(16, "0").slice(0, 16);
  const item = {
    id: src._id, name: src.name, type: src.type, slug: src.system?.slug ?? null,
    system: src.system, flags: src.flags ?? {},
    toObject: () => clone(src),
    get remainingDuration() {
      const d = src.system.duration;
      const mult = { rounds: 6, minutes: 60, hours: 3600, days: 86400 }[d?.unit];
      if (!mult) return { expired: false, remaining: Infinity };
      const remaining = src.system.start.value + d.value * mult - now();
      return { remaining, expired: remaining <= 0 };
    },
  };
  return item;
}

/** persistent-damage condition from the real pack data; the runtime-only `system.persistent` block is added as pf2e does (damageType, formula, dc). */
export function persistentDamage(damageType, opts) {
  const base = packJson("conditions", "persistent-damage.json");
  base.system.persistent = { damageType, formula: "1d6", dc: 15 };
  base.system.slug = "persistent-damage";
  return makeItem({ ...base, _id: `pd${damageType}`.padEnd(16, "0") }, opts);
}

export function condition(slug, extra = {}, opts) {
  const base = packJson("conditions", `${slug}.json`);
  base.system.slug = slug;
  base.system.references = { ...base.system.references, ...(extra.references ?? {}) };
  return makeItem({ ...base, _id: extra.id ?? slug.padEnd(16, "0").slice(0, 16) }, opts);
}

/** An effect (or affliction) source in the shape of the real pack effects: duration {unit,value,expiry}, start {value,initiative}, traits. */
export function effectItem({ id, name, type = "effect", traits = [], duration = { unit: "unlimited", value: -1, expiry: null, sustained: false }, start = 0 }, opts) {
  return makeItem({ _id: id, name, type, img: "icons/x.svg", system: { description: { value: "" }, duration, rules: [], start: { value: start, initiative: null }, traits: { value: traits }, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") }, flags: {} }, opts);
}

/** A fake actor that keeps `items`, stores flags the way Foundry does, and records call order. */
export async function makeActor(items = [], { hp = 30, effectsCheckImmunity = null } = {}) {
  const { foundrySetFlag } = await import("./foundry-flag-store.mjs");
  const flags = {};
  const log = [];
  const actor = {
    id: "act1", name: "Gasper", type: "npc", uuid: "Actor.act1", items, flags, log,
    system: { attributes: { hp: { value: hp, max: 30 } } },
    get itemTypes() { return { effect: items.filter((i) => i.type === "effect"), condition: items.filter((i) => i.type === "condition"), action: [] }; },
    getFlag: (m, k) => flags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { log.push(["setFlag", k]); foundrySetFlag((flags[m] ??= {}), k, v); }),
    unsetFlag: vi.fn(async (m, k) => { delete flags[m]?.[k]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      log.push(["delete", [...ids]]);
      for (const id of ids) { const i = items.findIndex((x) => x.id === id); if (i >= 0) items.splice(i, 1); }
    }),
    createEmbeddedDocuments: vi.fn(async (_t, sources, opts) => {
      log.push(["create", sources.map((s) => s._id), opts]);
      if (effectsCheckImmunity && effectsCheckImmunity(actor, sources)) throw new Error("immune");
      return sources.map((s) => { const it = makeItem(s, { now: actor.now }); items.push(it); return it; });
    }),
  };
  items.get = (id) => items.find((i) => i.id === id);
  return actor;
}
