/**
 * #1051: Rust is one named ability whose wording differs per creature: the
 * Rust Monster's "antenna Strike", the vloriak's "tongue Strike", Rusty Mae's
 * "claws Strike", the ore louse's "mandibles or oxidizing spit Strike" (3d6),
 * the rust ooze's critical-only "pseudopod Strike". Rather than hard-coding
 * one limb, the rider reads the creature's OWN Rust description (pf2e 8.7.2)
 * and matches its Strikes against the limb names the text gives. Pure; no
 * Foundry globals.
 */

function plainText(html) {
  return String(html ?? "")
    .replace(/@UUID\[[^\]]*\](?:\{([^}]*)\})?/g, (_m, label) => label ?? "")
    .replace(/@Damage\[([^\]]*(?:\[[^\]]*\])*[^\]]*)\]/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lowercase, dashes to spaces, each word singularised (claws -> claw). */
function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .join(" ");
}

/**
 * The facts a Rust description states, or null when it names no Strike:
 * `limbs` (the Strike names, from "succeeds at a(n) <limb(s)> Strike"),
 * `critOnly` ("critically succeeds at"), `dice` (the first @Damage dice),
 * `doubleOnCrit` ("doubled"/"double damage" on a critical hit) and
 * `disarm` (the text names a Disarm attempt).
 */
export function parseRustAbility(description) {
  const text = plainText(description);
  const match = /(critically )?succeeds at (?:an?|the) (.+?) Strikes?\b/i.exec(text);
  if (!match) return null;
  const limbs = match[2]
    .split(/\s+or\s+/i)
    .map(normalize)
    .filter(Boolean);
  if (!limbs.length) return null;
  const dice = /\b(\d+d\d+)\b/.exec(text)?.[1] ?? null;
  return {
    limbs,
    critOnly: Boolean(match[1]),
    dice,
    doubleOnCrit: /\bdoubled?\b[^.]*\bcritical hit|double damage on a critical/i.test(text),
    disarm: /\bDisarm\b/.test(text),
  };
}

/** True when the Strike's own name (label, slug, item slug/name) contains one
 * of the limb names as whole words. */
export function strikeMatchesLimbs(strike, limbs) {
  const name = ` ${normalize([strike?.label, strike?.slug, strike?.item?.slug, strike?.item?.name].filter(Boolean).join(" "))} `;
  return (limbs ?? []).some((limb) => name.includes(` ${limb} `));
}

/** The parsed Rust ability of the item (`system.description.value`). */
export function rustAbilityOf(abilityItem) {
  return parseRustAbility(abilityItem?.system?.description?.value);
}
