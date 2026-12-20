/**
 * #2763: the Death Grip curse's healing halving. "While the curse lasts, the creature regains only half as many HP from effects with both the
 * healing and vitality traits" (the Slithermaw: "from vitality healing effects"). Halved rounded down: the rules give healing no minimum.
 *
 * Where the traits come from (pf2e 8.7.2 `applyDamageFromMessage`, pf2e.mjs ~55670): the chat card's Heal button calls
 * `actor.applyDamage({ damage: <a negative number>, token, item: <the card's item>, rollOptions: <Set> })`; the item's traits are
 * `item.system.traits.value` (an Array in the source, `item.traits` a Set on a live document) and the roll options carry `item:trait:<t>` only for the
 * context options of the card. Module-driven heals (battle medicine, the AI's Heal spells) pass neither item nor roll options, so their traits are
 * UNREADABLE: they are not halved and the GM is told (a whisper naming the creature). A heal with no readable item at all is never guessed at.
 *
 * Installed as its own `applyDamage` wrapper on EVERY client (not only the GM's): a player's own Heal click runs `applyDamage` on the player's
 * client (reaction-intercept.mjs's wrapper is GM-only), and a curse victim is usually a player character. The original is always called, with the
 * original arguments when anything here throws. No dungeon-combat import.
 */
import { MODULE_ID, nameOf } from "./curse-common.mjs";
import { DEATH_GRIP_FLAG, deathGripCursesOn } from "./death-curse.mjs";

const traitsFrom = (list) => (list instanceof Set ? [...list] : Array.isArray(list) ? list : []);

/**
 * The traits of the healing source of `args` as a Set, or null when none can be read: the item's `system.traits.value` and `traits`, plus any
 * `item:trait:<t>` roll option. Never throws.
 */
export function healingTraitsOf(args) {
  try {
    const out = new Set();
    let seen = false;
    const item = args?.item;
    for (const list of [item?.system?.traits?.value, item?.traits]) {
      if (list instanceof Set || Array.isArray(list)) {
        seen = true;
        for (const t of traitsFrom(list)) if (typeof t === "string") out.add(t);
      }
    }
    const options = args?.rollOptions;
    if (options instanceof Set || Array.isArray(options)) {
      for (const o of traitsFrom(options)) {
        if (typeof o === "string" && o.startsWith("item:trait:")) {
          seen = true;
          out.add(o.slice("item:trait:".length));
        }
      }
    }
    return seen ? out : null;
  } catch {
    return null;
  }
}

/**
 * `{ args, halved, note }`: `args` with a halved `damage` when `actor` carries a Death Grip curse whose listed traits the heal has; `halved`
 * `{ from, to }`; `note` a GM note when the actor is cursed, the application is a heal and its traits cannot be read. Anything that is not a
 * negative-number heal on a cursed actor is returned as is (the same `args` object).
 */
export function halveCursedHealing(actor, args) {
  const same = { args, halved: null, note: null };
  try {
    const amount = args?.damage;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount >= 0) return same;
    const curses = deathGripCursesOn(actor);
    if (!curses.length) return same;
    const traits = healingTraitsOf(args);
    if (!traits) return { ...same, note: `${nameOf(actor)} carries a Death Grip curse and regained ${-amount} HP from a source whose traits could not be read: the healing was not halved. Halve it by hand if the source has both the healing and vitality traits (the Slithermaw's curse: the vitality trait).` };
    const applies = curses.some((c) => {
      const list = c.flags?.[MODULE_ID]?.[DEATH_GRIP_FLAG]?.halves;
      return Array.isArray(list) && list.length > 0 && list.every((t) => traits.has(t));
    });
    if (!applies) return same;
    const from = -amount;
    const to = Math.floor(from / 2);
    return { args: { ...args, damage: -to }, halved: { from, to }, note: null };
  } catch {
    return same;
  }
}

/**
 * Wraps `documentClass.prototype.applyDamage` once (own marker). `whisper(html)` is called with the unreadable-traits note. Returns whether it is
 * installed. `documentClass` is injected for tests.
 */
export function installCursedHealingWrapper({ documentClass = globalThis.CONFIG?.Actor?.documentClass, whisper = null } = {}) {
  const proto = documentClass?.prototype;
  if (typeof proto?.applyDamage !== "function") return false;
  if (proto.applyDamage.__pf2edcCursedHealing) return true;
  const original = proto.applyDamage;
  async function wrapped(args, ...rest) {
    let adjusted = args;
    try {
      const result = halveCursedHealing(this, args);
      adjusted = result.args;
      if (result.note && typeof whisper === "function") await whisper(`<p>${result.note}</p>`);
    } catch (err) {
      adjusted = args;
      console.error(`${MODULE_ID} | #2763: halving cursed healing failed:`, err?.message ?? err);
    }
    return original.call(this, adjusted, ...rest);
  }
  wrapped.__pf2edcCursedHealing = true;
  wrapped.__pf2edcOriginal = original;
  proto.applyDamage = wrapped;
  return true;
}
