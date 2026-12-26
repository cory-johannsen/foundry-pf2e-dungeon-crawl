// #3797: "loses N Hit Points" is HP loss, not damage: it lowers CURRENT HP only. Temporary HP and resistances play no part, nothing goes through applyDamage,
// no damage card posts and no damage-taken record is made (the corpselight wisp's "loses 1 Hit Point" is the precedent, corpselight-hooks.mjs). A creature
// at 0 goes through the injected defeat. Leaf: imports nothing, never touches the combat core (#2388); the core passes its own defeat function.
const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * Reduces `actor`'s current HP by `amount` (a positive number), stopping at 0, and calls `applyDefeat()` when the result is 0. Rolls nothing. Resolves
 * `{ lost, hp }`: what was actually taken and the new HP; `{ lost: 0, hp: null }` when HP or amount is unreadable or the write failed. Never throws.
 */
export async function applyHpLoss(actor, amount, { applyDefeat } = {}) {
  try {
    const hp = Number(actor?.system?.attributes?.hp?.value);
    const n = Number(amount);
    if (!actor || !Number.isFinite(hp) || !Number.isFinite(n) || n <= 0) return { lost: 0, hp: null };
    if (hp <= 0) return { lost: 0, hp: 0 };
    const next = Math.max(0, hp - Math.trunc(n));
    await actor.update({ "system.attributes.hp.value": next });
    if (next === 0) {
      try {
        await applyDefeat?.();
      } catch (err) {
        console.error(`${MODULE_ID} | #3797: defeating ${actor.name} after HP loss failed:`, err?.message ?? err);
      }
    }
    return { lost: hp - next, hp: next };
  } catch (err) {
    console.error(`${MODULE_ID} | #3797: HP loss on ${actor?.name} failed:`, err?.message ?? err);
    return { lost: 0, hp: null };
  }
}
