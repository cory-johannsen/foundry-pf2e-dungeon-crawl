/**
 * #3599: a defender-side effect that says "the next Strike made against them" ends on that attack. pf2e's `removeAfterRoll` consumes on the
 * BEARER's own roll, and an incoming Strike is the attacker's, so the module ends it: `data/effect-incoming-attack-ends.json` (hash-pinned,
 * whole-or-nothing) names the effects; the one place that builds a linked effect for a target stamps a listed one with
 * `flags[MODULE_ID].endsOnIncomingAttack = { attackKinds, attacker, sourceId }`; one `createChatMessage` handler (active GM only) deletes the
 * target's matching stamped effects AFTER the roll (the message exists after the roll, so the modifier applied to the triggering attack).
 * Either outcome ends it (the texts say "against the next Strike", not "that hits"). The target comes from the context, not the speaker (#3154).
 * Never imports dungeon-combat.mjs (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { isStrikeAttackContext } from "./combat-primitives.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const KINDS = ["strike", "spell"];
const ATTACKERS = ["any", "notSource"];

/** Defender-side "next attack" abilities this lifecycle deliberately does not cover, with why (#3599 audit). */
export const LEFT_OUT = Object.freeze([
  { ability: "Sythi: Nervous Retreat", reason: "the Saboteur's +2 circumstance AC against the next attack that targets him is inline text with no pack effect to pin or stamp" },
  { ability: "Distracting Halfling", reason: "Krell's Off-Guard to the next attack made against the target is inline text: no pack effect, so no stamp site" },
  { ability: "Threatening Dance", reason: "the battle dancer's Off-Guard to the next attack by anyone but her is inline text: no pack effect, so no stamp site" },
  { ability: "Pent-Up Taunt / Pragmatic Aid / Coordinated Distraction / I'll Get You into Position", reason: "tied to an ally's attacks, not the next attack against the bearer" },
  { ability: "Baffling Bluff / Counter Feint / Focus Hatred and the like", reason: "attacker-side: Off-Guard against the actor's own next attack" },
  { ability: "Create Opening's extra Reactive Strike", reason: "a separate capability; this lifecycle models only the -2 AC and its end" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const slugify = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!["effectSlug", "descriptionHash", "attackKinds", "attacker", "ends", "reviewer"].includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^effect-[a-z0-9-]+$/.test(String(e.effectSlug))) p.push("effectSlug must be effect-<slug>");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Array.isArray(e.attackKinds) || !e.attackKinds.length || !e.attackKinds.every((k) => KINDS.includes(k)) || new Set(e.attackKinds).size !== e.attackKinds.length) p.push("attackKinds must be a non-empty list of distinct strike | spell");
  if (!ATTACKERS.includes(e.attacker)) p.push("attacker must be any | notSource");
  if (e.ends !== "afterAnyOutcome") p.push("ends must be afterAnyOutcome");
  if (typeof e.reviewer !== "string" || !e.reviewer) p.push("reviewer required");
  return p;
}

/** `{ entries, problems }`: a bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateIncomingEndsTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.effectSlug ? ` (${e.effectSlug})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.effectSlug}|${e.descriptionHash}`;
    if (pins.has(pin)) return problems.push(`${where}: duplicate effectSlug and descriptionHash`);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadIncomingEndsTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/effect-incoming-attack-ends.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateIncomingEndsTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3599: skipping incoming-attack table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3599: incoming-attack table unavailable:`, err?.message ?? err);
    return [];
  }
}

export const getIncomingEndsTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export function setIncomingEndsTable(entries) {
  TABLE_CACHE = entries;
}

/** `{ attackKinds, attacker }` for an effect source whose slug and description hash match a row, else null. */
export function incomingEndsFor(source, table = getIncomingEndsTable()) {
  try {
    if (!isObj(source) || !Array.isArray(table) || !table.length) return null;
    const slug = source.system?.slug ?? slugify(source.name);
    const hash = descriptionHash(source.system?.description?.value);
    const e = table.find((x) => x.effectSlug === slug && x.descriptionHash === hash);
    return e ? { attackKinds: [...e.attackKinds], attacker: e.attacker } : null;
  } catch {
    return null;
  }
}

/** `source` with the stamp for a listed effect (never mutates its input); `source` itself when unlisted. */
export function stampIncomingEnds(source, sourceId, table = getIncomingEndsTable()) {
  const ends = incomingEndsFor(source, table);
  if (!ends) return source;
  return { ...source, flags: { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), endsOnIncomingAttack: { ...ends, sourceId: sourceId ?? null } } } };
}

/** "strike" | "spell" | null for an attack message's `flags.pf2e.context` (a spell attack is `type: "attack-roll"` with the spell-attack-roll domain). */
export function attackKindOf(context) {
  if (!isObj(context) || (context.type !== "attack-roll" && context.type !== "spell-attack-roll")) return null;
  if (isStrikeAttackContext(context)) return "strike";
  const domains = Array.from(context.domains ?? []);
  const options = Array.from(context.options ?? []);
  if (context.type === "spell-attack-roll" || domains.includes("spell-attack-roll") || options.includes("item:type:spell")) return "spell";
  return null;
}

/** Pure: does an attack of `context` by `attackerActorId` end a stamped effect? */
export function attackMatches(stamp, context, { attackerActorId } = {}) {
  if (!isObj(stamp) || !Array.isArray(stamp.attackKinds)) return false;
  const kind = attackKindOf(context);
  if (!kind || !stamp.attackKinds.includes(kind)) return false;
  if (stamp.attacker === "notSource" && attackerActorId != null && attackerActorId === stamp.sourceId) return false;
  return true;
}

const effectsOf = (actor) => (Array.isArray(actor?.itemTypes?.effect) ? actor.itemTypes.effect : Array.from(actor?.items ?? []).filter((i) => i?.type === "effect"));

/** The stamped effects on `actor` that an attack of `context` ends. */
export function endedEffectsFor(actor, context, attackerActorId) {
  return effectsOf(actor).filter((fx) => attackMatches(fx?.flags?.[MODULE_ID]?.endsOnIncomingAttack, context, { attackerActorId }));
}

/** The createChatMessage handler (active GM only). `deps` default to the live world. */
export function makeIncomingAttackHandler(deps = {}) {
  const isGm = deps.isActiveGm ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false);
  const combats = deps.combats ?? (() => globalThis.game?.combats?.contents ?? []);
  const seen = new Set();
  return async function onIncomingAttack(message) {
    try {
      if (!isGm()) return;
      const context = message?.flags?.pf2e?.context;
      if (!attackKindOf(context)) return;
      const tokenUuid = context.target?.token;
      const tokenId = typeof tokenUuid === "string" ? tokenUuid.split(".").pop() : null;
      if (!tokenId) return;
      if (message.id) {
        if (seen.has(message.id)) return;
        seen.add(message.id);
      }
      const sceneId = tokenUuid.match(/Scene\.([^.]+)\./)?.[1] ?? null;
      let actors = [];
      for (const combat of combats()) {
        if (sceneId && combat?.scene?.id && combat.scene.id !== sceneId) continue;
        const target = combatantForTokenId(combat, tokenId);
        if (target?.actor) actors.push(target.actor);
      }
      if (!actors.length) {
        const token = globalThis.game?.scenes?.get?.(sceneId)?.tokens?.get?.(tokenId);
        if (token?.actor) actors = [token.actor];
      }
      const attackerActorId = message.speaker?.actor ?? context.actor ?? null;
      for (const actor of new Set(actors)) {
        for (const fx of endedEffectsFor(actor, context, attackerActorId)) {
          try {
            await fx.delete?.();
          } catch (err) {
            console.error(`${MODULE_ID} | #3599: ending ${fx?.name} failed:`, err?.message ?? err);
          }
        }
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #3599: incoming-attack check failed:`, err?.message ?? err);
    }
  };
}

/** Registers the one handler. It needs no table (the stamp on the effect says what ends it); the table loads where the stamp is made. `hooks` is the Foundry `Hooks`. */
export function registerIncomingAttackLifecycle(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("createChatMessage", makeIncomingAttackHandler(deps));
}
