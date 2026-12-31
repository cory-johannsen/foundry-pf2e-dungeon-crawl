import { recordNpcAbilityExpiry } from "./combat-leaves.mjs";
import { segmentStamp } from "./troop-area-fanout.mjs"; // #4431

// #2449: a reviewed save-override degree can name a pack effect item (`effectItem`, a compendium UUID). The item is created on the
// target as the pack has it (its own rule element carries any predicate and number; the module writes none), flagged module-owned and
// tracked for as long as the degree's first condition lasts; the combat-end sweep also removes it (`endsWithCombat`).
const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "npcAbilityEffectItem";

/** The card phrase for the grant, or null when the degree names no effect item. Never throws. */
export async function grantDegreeEffectItem({ combat, item, target, degree, deps = {} }) {
  const uuid = degree?.effectItem;
  if (!uuid) return null;
  const fromUuid = deps.fromUuid ?? globalThis.fromUuid;
  const recordExpiry = deps.recordExpiry ?? recordNpcAbilityExpiry;
  let name = `Effect: ${item?.name ?? "effect item"}`; // the pack item's own name once it resolves
  try {
    const doc = await fromUuid(uuid);
    if (!doc) throw new Error(`${uuid} did not resolve`);
    const source = doc.toObject();
    name = source.name ?? name;
    const actor = target?.actor;
    const held = Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.[FLAG]?.uuid === uuid);
    if (held) return `${name} (already in place)`;
    source.flags = { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), [FLAG]: { uuid, source: item?.name ?? null }, endsWithCombat: true } };
    const [created] = await actor.createEmbeddedDocuments("Item", [source]);
    const slug = degree.conditions?.[0]?.slug;
    if (created?.id && slug) {
      await recordExpiry(combat, { targetId: target.id, ...segmentStamp(target), effectItemId: created.id, conditionSlug: null, expiry: { whileCondition: slug }, expiresAtWorldTime: null, source: item?.name ?? null });
    }
    return name;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2449: granting ${uuid} failed:`, err?.message ?? err);
    return `${name} FAILED -- apply by hand`;
  }
}
