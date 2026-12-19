/**
 * #2458: Taljjae's Exit Stage, "Trigger Taljjae is reduced to 0 Hit Points. Effect Taljjae retains 1 Hit Point and teleports to an empty
 * space within 30 feet. One of its masks remains behind and is broken." Pure rules plus an executor whose collaborators are injected
 * (`core`), so this module imports no combat code (#2388); `exit-stage-core.mjs` supplies the real core.
 *
 * Owner-approved readings (comment on #2458): "within 30 feet" is 6 squares, the destination the empty square farthest from the nearest
 * enemy; the mask that breaks is, in order, an unbroken mask removed this cycle (not the worn one), any other unbroken mask it is not
 * wearing, then the worn mask. No Wounded is added (the text gives none, unlike Ferocity).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { MASK_NAMES, itemList } from "./change-characters-logic.mjs";

export const EXIT_STAGE_PIN = Object.freeze({ name: "Exit Stage", descriptionHash: "1f0d8cb8e4e01f" });
export const EXIT_STAGE_RANGE_SQUARES = 6; // 30 feet, Chebyshev (the module's #932 teleport reading)

/** The pack item, unchanged: a reaction named Exit Stage whose text hashes to the reviewed pin. */
export function isExitStageItem(item) {
  if (!item || item.type !== "action" || item.name !== EXIT_STAGE_PIN.name) return false;
  if (item.system?.actionType?.value !== "reaction") return false;
  return descriptionHash(item.system?.description?.value) === EXIT_STAGE_PIN.descriptionHash;
}

/** The mask Exit Stage breaks (`record` is the normalised #2130 cycle record, `held` the mask names the actor carries), or null. */
export function chooseBrokenMask(record, held) {
  const holds = new Set((held ?? []).filter((m) => MASK_NAMES.includes(m)));
  const broken = new Set(record?.broken ?? []);
  const worn = record?.worn ?? null;
  const first = (pred) => MASK_NAMES.find((m) => holds.has(m) && !broken.has(m) && pred(m)) ?? null;
  const removed = new Set(record?.wornThisCycle ?? []);
  const pick = first((m) => m !== worn && removed.has(m)) ?? first((m) => m !== worn);
  if (pick) return pick;
  return worn && MASK_NAMES.includes(worn) && !broken.has(worn) ? worn : null;
}

const DEFAULT_TEXT = Object.freeze({
  card: ({ name, gx, gy, mask }) => `<p><strong>${name}</strong> slips away! Exit Stage keeps it at 1 HP and teleports it to square (${gx}, ${gy}); ${mask} is left behind, broken.</p>`,
  cardNoMask: ({ name, gx, gy }) => `<p><strong>${name}</strong> slips away! Exit Stage keeps it at 1 HP and teleports it to square (${gx}, ${gy}); no mask is left to break.</p>`,
  cardStay: ({ name, mask }) => `<p><strong>${name}</strong> slips away! Exit Stage keeps it at 1 HP; ${mask} is left behind, broken.</p>`,
  cardBare: ({ name }) => `<p><strong>${name}</strong> slips away! Exit Stage keeps it at 1 HP.</p>`,
  noteStay: ({ name }) => `<p>${name}'s Exit Stage found no empty square within 30 feet (or the move failed): it stayed where it stood.</p>`,
  noteNoMask: ({ name }) => `<p>${name}'s Exit Stage broke no mask: none it holds is left unbroken.</p>`,
});

/**
 * Exit Stage's effect for `reactor` (its reaction is already spent by the caller). Returns `{ cancelled: true }` like Ferocity, so the
 * defeat is cancelled. `core`: `planDestination(combat, reactor, squares) -> {gx,gy}|null`, `teleport(combat, reactor, cell) -> Promise<boolean>`,
 * `readRecord(actor)`, `markMaskBroken(actor, mask)`, `postCard(html)`, `gmNote(html)`, optional `text(key, data)` (localised).
 */
export async function executeExitStage(combat, reactor, item, core) {
  const actor = reactor.actor;
  await actor.update({ "system.attributes.hp.value": 1 });
  const dest = core.planDestination(combat, reactor, EXIT_STAGE_RANGE_SQUARES);
  const arrived = dest ? await core.teleport(combat, reactor, dest) : false;
  const mask = chooseBrokenMask(core.readRecord(actor), masksHeld(actor));
  if (mask) await core.markMaskBroken(actor, mask);
  const data = { name: reactor.name ?? actor.name ?? "Taljjae", gx: dest?.gx, gy: dest?.gy, mask };
  const t = (key) => (core.text ? core.text(key, data) : DEFAULT_TEXT[key](data));
  const card = arrived ? (mask ? "card" : "cardNoMask") : mask ? "cardStay" : "cardBare";
  await core.postCard(t(card));
  if (!arrived) await core.gmNote(t("noteStay"));
  if (!mask) await core.gmNote(t("noteNoMask"));
  return { cancelled: true };
}

function masksHeld(actor) {
  return itemList(actor?.items).filter((i) => i?.type === "equipment" && MASK_NAMES.includes(i.name)).map((i) => i.name);
}
