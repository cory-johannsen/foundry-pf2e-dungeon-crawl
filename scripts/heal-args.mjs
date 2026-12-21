/**
 * #3228 / #3277: the argument object of a module-driven heal. The system's `actor.applyDamage` applies a negative amount as healing and
 * takes the source `item` and `rollOptions`; the cursed-healing wrapper (#2763, Death Grip's halving) and the Suspend Soul seam (#2766)
 * read the healing traits from exactly those two keys. Every negative `applyDamage` in scripts/ goes through here (the scan guard
 * tests/heal-args-guard.test.mjs), so a heal source with traits tells the wrappers what it is. No trait is ever guessed: no item, or an
 * item with no readable traits, passes neither key and keeps today's call shape (and today's GM note from the wrapper).
 *
 * Pure: no Foundry globals, no imports.
 */

const traitsOf = (item) => {
  const out = new Set();
  for (const list of [item?.traits, item?.system?.traits?.value]) {
    if (list instanceof Set || Array.isArray(list)) for (const t of list) if (typeof t === "string" && t) out.add(t);
  }
  return out;
};

/**
 * `{ damage: -amount, token, item?, rollOptions?, skipIWR? }`. `amount` is a finite number of at least 0 (the helper negates it, so a
 * damage amount can never pass through: a negative, NaN or non-number throws; 0 is a no-op heal and stays 0). `rollOptions` is a Set of
 * `item:trait:<t>` from the item's `traits` (live Set) or `system.traits.value` (compendium Array). `skipIWR` only when true.
 */
export function healApplyArgs({ amount, token, item, skipIWR } = {}) {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) throw new Error(`healApplyArgs: amount must be a finite number of at least 0, got ${String(amount)}`);
  const args = { damage: 0 - amount, token };
  const traits = item ? traitsOf(item) : new Set();
  if (item && traits.size) {
    args.item = item;
    args.rollOptions = new Set([...traits].map((t) => `item:trait:${t}`));
  }
  if (skipIWR === true) args.skipIWR = true;
  return args;
}
