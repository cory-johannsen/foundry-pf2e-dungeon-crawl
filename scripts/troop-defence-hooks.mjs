/**
 * #2270: the troop-defence hooks (the pure logic is troop-defence.mjs). `createItem`: a creature that becomes Deafened loses its effects flagged
 * `endsWhenDeafened` (Commanding Shout, an auditory effect that acts "within earshot"). Registered by module.mjs through safeRegister; `deps`
 * (`isActiveGm`) default to the live world. Active GM only, idempotent (a second run finds nothing), never throws.
 */
import { endsWhenDeafenedIds } from "./troop-defence.mjs";
import { isActiveGmClient } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The PF2e auditory trait: "A spell or effect with the auditory trait has its effect only if the target can hear it", and Deafened: "You are immune to
 * auditory effects while deafened" (pf2e 8.7.2, lang TraitDescriptionAuditory and the Deafened condition). */
export async function handleDeafenedCreated(item, deps = {}) {
  try {
    if (!(deps.isActiveGm ?? isActiveGmClient)()) return;
    if (item?.type !== "condition" || item.slug !== "deafened") return;
    const actor = item.parent;
    if (!actor || typeof actor.deleteEmbeddedDocuments !== "function") return;
    const ids = endsWhenDeafenedIds(actor);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: ending a Deafened creature's earshot effect failed:`, err?.message ?? err);
  }
}

export function registerTroopDefenceHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("createItem", (item) => handleDeafenedCreated(item, deps));
}
