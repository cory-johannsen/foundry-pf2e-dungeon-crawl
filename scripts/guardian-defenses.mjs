/**
 * #2360: the higher AC or saving throw of a bonded guardian and its host, and area effects on both (Chakanaj; Tattoo Guardian;
 * Thorn Guardian, pf2e 8.7.2): "Attacks that target the guardian target the host instead, but use the higher AC or saving throw
 * values between the guardian and the host. Area effects apply to both the guardian and the host, as normal."
 *
 *  - Higher values. While a guardian's bond record is `bonded`, its host carries ONE module-managed effect (the pattern of #2586's
 *    ward effect, devoted-guardian.mjs) with an UNTYPED `FlatModifier` per statistic (ac, fortitude, reflex, will) of
 *    `max(0, guardianValue - hostValueWithoutThisEffect)`. The host value counts every other bonus and penalty the host has (cover,
 *    a raised shield, Devoted Guardian's ward: circumstance modifiers) and leaves out only this effect's own modifier, so the host
 *    ends at max(guardian, host) EXACTLY. An untyped modifier always stacks (pf2e `applyStackingRules`); a circumstance one would
 *    not stack with the host's own cover and would leave it below the guardian's value. Plan changed to meet RAW exactly
 *    (dispatcher ruling): untyped modifier computed against the host's full value.
 *  - `reconcileDefenses` is idempotent (it writes only when the rules differ) and runs, deferred one tick on the active GM client,
 *    from the events that can change a value or end a pair (registerGuardianDefenseHooks).
 *  - Areas. The hidden guardian is dropped from targeting (#2011), so `withBondedGuardians` adds it back to an area's set whenever
 *    its bonded host is in it; the guardian then rolls its own save as any target. A Region a player placed (the system's own
 *    targeting, which the module cannot change) whispers the GM instead (`onRegionCreated`).
 *  - #2857, the remaining paths. INCLUDED through `withBondedGuardians`: foeAreaDamage (Manipulate Flames; the guardian's own persistent fire decides) and
 *    the Elemental Eruption of Overflowing Tide (its save and damage; the PUSH moves the host only, "moves with its host"). A player-placed MeasuredTemplate
 *    whispers the GM once (`onTemplateCreated`). Already covering the hidden guardian, pinned by tests: the trap area scan, the area-move scans, ally-buff
 *    areas and the hear-command pool. Not changed: other forced-movement abilities.
 *
 * Imports only bond.mjs, and never dungeon-combat.mjs (#2388).
 */
import { tokenInArea } from "./area-inclusion.mjs"; // #4256
import { guardiansBondedTo } from "./bond.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2360:`;
export const EFFECT_SLUG = "guardian-higher-defenses";
export const DEFENSE_FLAG = "guardianDefenses";
/** The four statistics, in the stable rule order; AC reads `armorClass`, a save reads `saves.<slug>`. */
export const STATS = Object.freeze(["ac", "fortitude", "reflex", "will"]);
const LABELS = Object.freeze({ ac: "AC", fortitude: "Fortitude", reflex: "Reflex", will: "Will" });
const NAME_PREFIX = "Effect: Guardian Defenses";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const noDeltas = () => ({ ac: 0, fortitude: 0, reflex: 0, will: 0 });

// ---- reading a statistic -----------------------------------------------------------------------------------------------------

/**
 * `{ value, modifiers }` of one statistic of `actor`, or null. Live shape (pf2e 8.7.2): AC is `actor.armorClass` (a
 * StatisticDifficultyClass: `value` = 10 + total, `modifiers` an Array of Modifier with slug, modifier, type, enabled, ignored); a
 * save is `actor.saves.<slug>` (a Statistic: `mod` the check total, `check.modifiers` the same Modifier shape). The compendium
 * shape has neither, so it falls back to `system.attributes.ac.value` / `system.saves.<slug>.value` with no modifier list.
 */
export function statisticOf(actor, key) {
  try {
    if (!actor) return null;
    if (key === "ac") {
      const ac = actor.armorClass;
      if (finite(ac?.value)) return { value: ac.value, modifiers: Array.from(ac.modifiers ?? []) };
      const raw = actor.system?.attributes?.ac?.value;
      return finite(raw) ? { value: raw, modifiers: [] } : null;
    }
    const save = actor.saves?.[key];
    if (finite(save?.mod)) return { value: save.mod, modifiers: Array.from(save.check?.modifiers ?? []) };
    const raw = actor.system?.saves?.[key]?.value;
    return finite(raw) ? { value: raw, modifiers: [] } : null;
  } catch {
    return null;
  }
}

/** What the module's own modifier contributes to `statistic`: the enabled, not-ignored modifiers with its slug. */
export function counted(statistic) {
  return Array.from(statistic?.modifiers ?? [])
    .filter((m) => m?.slug === EFFECT_SLUG && m.enabled !== false && m.ignored !== true)
    .reduce((sum, m) => sum + (Number(m.modifier) || 0), 0);
}

/** The statistic's value with this module's own modifier left out (every other bonus and penalty stays); null for no statistic. */
export function hostValueWithout(statistic) {
  return statistic && finite(statistic.value) ? statistic.value - counted(statistic) : null;
}

/** Per statistic `{ guardian, host, delta }`: the guardian's value, the host's value without the module's modifier, and the gap. */
export function defenseReads(guardianActor, hostActor) {
  const out = {};
  for (const key of STATS) {
    const guardian = statisticOf(guardianActor, key)?.value ?? null;
    const host = hostValueWithout(statisticOf(hostActor, key));
    out[key] = { guardian, host, delta: finite(guardian) && finite(host) ? Math.max(0, guardian - host) : 0 };
  }
  return out;
}

/** `{ ac, fortitude, reflex, will }`: each `max(0, guardianValue - hostValueWithoutThisEffect)`. */
export function defenseDeltas(guardianActor, hostActor) {
  const reads = defenseReads(guardianActor, hostActor);
  return Object.fromEntries(STATS.map((k) => [k, reads[k].delta]));
}

/** The `FlatModifier` rules of `deltas`: untyped, one per statistic with a positive delta, in the stable order. */
export function rulesOf(deltas) {
  return STATS.filter((k) => (deltas?.[k] ?? 0) > 0).map((k) => ({ key: "FlatModifier", selector: k, type: "untyped", slug: EFFECT_SLUG, value: deltas[k] }));
}

const describeDeltas = (deltas) => STATS.filter((k) => (deltas?.[k] ?? 0) > 0).map((k) => `+${deltas[k]} ${LABELS[k]}`).join(", ");

/** The effect source for the host (no duration, flagged with the guardian), or null when every delta is 0. */
export function buildDefenseEffect({ guardian, host, deltas }) {
  const rules = rulesOf(deltas);
  if (!rules.length) return null;
  const guardianName = guardian?.name ?? guardian?.actor?.name ?? "the guardian";
  return {
    name: `${NAME_PREFIX} (${guardianName})`,
    type: "effect",
    img: "icons/magic/defensive/shield-barrier-glowing-blue.webp",
    system: {
      slug: EFFECT_SLUG,
      description: { value: `<p>${esc(guardianName)} is bonded with ${esc(host?.name ?? host?.actor?.name ?? "its host")}: attacks use the higher AC or saving throw of the two (${esc(describeDeltas(deltas))}).</p>` },
      rules,
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
    },
    flags: { [MODULE_ID]: { [DEFENSE_FLAG]: { guardianActorId: guardian?.actor?.id ?? null, guardianTokenId: guardian?.tokenId ?? guardian?.token?.id ?? null } } },
  };
}

// ---- reconciling -------------------------------------------------------------------------------------------------------------

const defenseFlagOf = (item) => item?.flags?.[MODULE_ID]?.[DEFENSE_FLAG] ?? null;
const isDefenseEffect = (item) => item?.type === "effect" && !!defenseFlagOf(item);
const tokensOf = (scene) => Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []).filter(Boolean);
const rawBond = (actor) => { try { return actor?.getFlag?.(MODULE_ID, "bond") ?? null; } catch { return null; } };
const nameOfToken = (t) => t?.name ?? t?.actor?.name ?? "a creature";

/** Defeated, dead or at 0 HP: a creature that is out of the pair. */
function isDowned(token) {
  const actor = token?.actor;
  if (!actor) return true;
  if (token.combatant?.isDefeated === true) return true;
  if (actor.statuses?.has?.("dead")) return true;
  const hp = actor.system?.attributes?.hp?.value;
  return finite(hp) && hp <= 0;
}

const defaultWhisper = (html) => {
  const cm = globalThis.ChatMessage;
  return cm?.create?.({ content: html, whisper: cm.getWhisperRecipients?.("GM")?.map((u) => u.id) });
};

/** The effects of this module on the actors of `scene`'s tokens and on `worldActors` (a deleted host token's linked actor). */
function existingEffects(scene, worldActors) {
  const seen = new Set();
  const out = [];
  for (const actor of [...tokensOf(scene).map((t) => t.actor), ...Array.from(worldActors ?? [])]) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    for (const item of Array.from(actor.items ?? [])) if (isDefenseEffect(item)) out.push({ actor, item });
  }
  return out;
}

/**
 * What every host on `scene` should carry: `Map<hostActor, Map<guardianActorId, { guardian, host, deltas }>>`. Pairs: a guardian
 * token whose actor's bond record is `bonded` to a host token on the scene; a downed guardian or host drops out. With several
 * guardians on one host the highest guardian value wins each statistic (only that guardian's effect carries the modifier).
 */
function desiredEffects(scene) {
  const tokens = tokensOf(scene);
  const byHost = new Map();
  for (const t of tokens) {
    const raw = rawBond(t.actor);
    if (raw?.state !== "bonded" || typeof raw.hostTokenId !== "string") continue;
    byHost.set(raw.hostTokenId, [...(byHost.get(raw.hostTokenId) ?? []), t]);
  }
  const out = new Map();
  for (const [hostTokenId, guardianTokens] of byHost) {
    const hostToken = tokens.find((t) => t.id === hostTokenId);
    if (!hostToken?.actor || isDowned(hostToken)) continue;
    const pairs = guardianTokens
      .filter((g) => g.actor && g.actor !== hostToken.actor && g.id !== hostTokenId && !isDowned(g))
      .map((g) => ({ g, reads: defenseReads(g.actor, hostToken.actor) }));
    const mine = new Map(pairs.map((p) => [p.g, noDeltas()]));
    for (const key of STATS) {
      const best = pairs
        .filter((p) => p.reads[key].delta > 0)
        .sort((a, b) => b.reads[key].guardian - a.reads[key].guardian || String(a.g.actor.id).localeCompare(String(b.g.actor.id)))[0];
      if (best) mine.get(best.g)[key] = best.reads[key].delta;
    }
    for (const { g } of pairs) {
      const deltas = mine.get(g);
      if (!rulesOf(deltas).length) continue;
      const entry = out.get(hostToken.actor) ?? new Map();
      entry.set(g.actor.id, { guardian: { name: nameOfToken(g), tokenId: g.id, actor: g.actor }, host: hostToken, deltas });
      out.set(hostToken.actor, entry);
    }
  }
  return out;
}

// #2900: compare in the LIVE shape. The system stores a FlatModifier's `selector` as an array, may hand `value` back as a string and adds
// keys of its own (priority, predicate); the source we write has `selector: "ac"`. Only what decides the modifier is compared.
const ruleKey = (r) => [[].concat(r?.selector ?? []).map(String).sort().join(","), r?.type ?? "untyped", r?.slug ?? null, Number(r?.value)];
const sameRules = (a, b) => JSON.stringify((a ?? []).map(ruleKey)) === JSON.stringify((b ?? []).map(ruleKey));

/** #2900: how long an identical "higher values" whisper (same scene, host, guardian, text) is not posted again. */
export const WHISPER_DEDUPE_MS = 10000;
const lastWhisper = new Map();
export function resetWhisperDedupe() { lastWhisper.clear(); }
const isRepeat = (key, html) => {
  const now = Date.now(), prior = lastWhisper.get(key);
  if (prior && prior.html === html && now - prior.at < WHISPER_DEDUPE_MS) return true;
  lastWhisper.set(key, { html, at: now });
  return false;
};
const guardianNameOfEffect = (item) => String(item?.name ?? "").replace(/^Effect: Guardian Defenses \((.*)\)$/, "$1") || "the guardian";

/**
 * Brings the host effects on `scene` in line with the bonded pairs: creates, updates (only when the rules differ) and removes, with
 * one GM whisper per change. Idempotent (a second call changes nothing) and never throws. `deps`: whisper(html), worldActors.
 */
export function reconcileDefenses(scene, deps = {}) {
  // #2900: Foundry's embedded writes are async and fire the events that schedule the next reconcile, so two passes used to overlap,
  // both saw "no effect yet" and both created one (the next pass then deleted the extra, whispering "end"). One pass per scene at a time.
  const key = scene?.id ?? scene;
  const run = (running.get(key) ?? Promise.resolve()).then(() => reconcileOnce(scene, deps));
  const tail = run.catch(() => {});
  running.set(key, tail);
  tail.then(() => { if (running.get(key) === tail) running.delete(key); });
  return run;
}

const running = new Map();

/** #2900: the "higher values" whisper, once per (scene, host, guardian, text) within WHISPER_DEDUPE_MS. */
async function whisperChange(key, whisper, actor, wanted) {
  const html = `<p><strong>Guardian Defenses:</strong> ${esc(actor.name)} uses ${esc(wanted.guardian.name)}'s higher values: ${esc(describeDeltas(wanted.deltas))}.</p>`;
  if (!isRepeat(key, html)) await whisper(html);
  lastWhisper.delete(`end:${key}`); // #2857: a pair that is lending again can end again with its own whisper
}

/**
 * #2857: true when another scene's bonded pair wants this effect. An actor's effects are read from every world actor (a deleted host token's linked actor), and a linked
 * actor is the same object on every scene, so a scene that does not hold the pair used to delete the effect another scene's pass had just created: a flip-flop of
 * create and delete (live: about every 300 ms, 39 "end" whispers to 1 "higher values").
 */
function wantedByAnotherScene(scene, actor, guardianActorId, deps) {
  try {
    const scenes = deps.otherScenes ?? Array.from(globalThis.game?.scenes ?? []);
    return scenes.some((other) => desiredEffects(other).get(actor)?.has(guardianActorId));
  } catch {
    return false;
  }
}

const warnedEnd = new Set();
/** Test seam: forget which end whispers were already warned about. */
export function resetEndWarnings() { warnedEnd.clear(); }

/**
 * #2857: the "end" whisper, once per (scene, host, guardian) within WHISPER_DEDUPE_MS. A repeat means a pass found the same doomed effect again inside the window
 * (a delete that did not take, or an effect created and removed in a cycle): the dedupe keeps the chat readable, so the repeat is reported ONCE per pair on the console
 * instead (it hides the whisper, not the cause).
 */
async function whisperEnd(key, whisper, actor, item) {
  const html = `<p><strong>Guardian Defenses</strong> end for ${esc(actor.name)}: ${esc(guardianNameOfEffect(item))} no longer lends its AC and saves.</p>`;
  if (!isRepeat(`end:${key}`, html)) { await whisper(html); return; }
  if (warnedEnd.has(key)) return;
  warnedEnd.add(key);
  console.warn(`${TAG} the end of the guardian defenses of ${actor?.name} was found again inside ${WHISPER_DEDUPE_MS} ms (a delete that did not take, or an effect created and removed in a cycle); further repeats are not whispered or logged`);
}

async function reconcileOnce(scene, deps) {
  const result = { created: 0, updated: 0, removed: 0 };
  try {
    if (!scene) return result;
    const whisper = deps.whisper ?? defaultWhisper;
    const worldActors = deps.worldActors ?? globalThis.game?.actors;
    const desired = desiredEffects(scene);
    const existing = existingEffects(scene, worldActors);
    const kept = new Set();
    const doomed = [];
    for (const { actor, item } of existing) {
      const wanted = desired.get(actor)?.get(defenseFlagOf(item).guardianActorId);
      if (!wanted && wantedByAnotherScene(scene, actor, defenseFlagOf(item).guardianActorId, deps)) continue; // #2857: not this scene's pair, so not this pass's to delete
      if (!wanted || kept.has(`${actor.id}:${defenseFlagOf(item).guardianActorId}`)) { doomed.push({ actor, item }); continue; }
      kept.add(`${actor.id}:${defenseFlagOf(item).guardianActorId}`);
      const source = buildDefenseEffect({ guardian: wanted.guardian, host: actor, deltas: wanted.deltas });
      const flag = defenseFlagOf(item);
      const rulesSame = sameRules(item.system?.rules, source.system.rules);
      if (rulesSame && flag.guardianTokenId === wanted.guardian.tokenId) continue;
      try {
        await actor.updateEmbeddedDocuments("Item", [{
          _id: item.id, "system.rules": source.system.rules, "system.description.value": source.system.description.value,
          [`flags.${MODULE_ID}.${DEFENSE_FLAG}`]: source.flags[MODULE_ID][DEFENSE_FLAG],
        }]);
        result.updated += 1;
        // #2900: a flag-only update (the guardian token id) changes no value, so it is silent; a value change posts once per content.
        if (!rulesSame) await whisperChange(`${scene?.id ?? scene}:${actor.id}:${wanted.guardian.actor?.id}`, whisper, actor, wanted);
      } catch (err) {
        console.error(`${TAG} updating the guardian defenses of ${actor?.name} failed:`, err?.message ?? err);
      }
    }
    for (const [actor, guardians] of desired) {
      for (const [guardianId, wanted] of guardians) {
        if (kept.has(`${actor.id}:${guardianId}`)) continue;
        try {
          await actor.createEmbeddedDocuments("Item", [buildDefenseEffect({ guardian: wanted.guardian, host: actor, deltas: wanted.deltas })]);
          result.created += 1;
          await whisperChange(`${scene?.id ?? scene}:${actor.id}:${guardianId}`, whisper, actor, wanted);
        } catch (err) {
          console.error(`${TAG} creating the guardian defenses of ${actor?.name} failed:`, err?.message ?? err);
        }
      }
    }
    for (const { actor, item } of doomed) {
      try {
        await actor.deleteEmbeddedDocuments("Item", [item.id]);
        result.removed += 1;
        lastWhisper.delete(`${scene?.id ?? scene}:${actor.id}:${defenseFlagOf(item)?.guardianActorId}`); // a later re-bond with the same values whispers again
        await whisperEnd(`${scene?.id ?? scene}:${actor.id}:${defenseFlagOf(item)?.guardianActorId}`, whisper, actor, item);
      } catch (err) {
        console.error(`${TAG} removing the guardian defenses of ${actor?.name} failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${TAG} reconciling the guardian defenses failed:`, err?.message ?? err);
  }
  return result;
}

// ---- the events --------------------------------------------------------------------------------------------------------------

/** The scenes holding a bonded guardian or one of this module's effects (the only ones a reconcile can change). */
function scenesWithGuardians() {
  return Array.from(globalThis.game?.scenes ?? []).filter((scene) =>
    tokensOf(scene).some((t) => rawBond(t.actor)?.state === "bonded" || Array.from(t.actor?.items ?? []).some(isDefenseEffect)));
}

const pending = new Set();
const defaultHookDeps = () => ({
  isGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
  defer: (fn) => setTimeout(fn, 0),
  scenes: scenesWithGuardians,
  reconcile: (scene) => reconcileDefenses(scene),
});

/**
 * Queues a reconcile of every relevant scene: active GM client only, deferred one tick (pf2e has prepared the actors by then, as
 * #2586's onWard*), and coalesced (a burst of events reconciles a scene once). Never throws.
 */
export function scheduleReconcile(deps = {}) {
  const d = { ...defaultHookDeps(), ...deps };
  try {
    if (!d.isGm()) return;
    for (const scene of d.scenes()) {
      const key = scene?.id ?? scene;
      if (pending.has(key)) continue;
      pending.add(key);
      d.defer(async () => {
        pending.delete(key);
        try { await d.reconcile(scene); } catch (err) { console.error(`${TAG} the deferred reconcile failed:`, err?.message ?? err); }
      });
    }
  } catch (err) {
    console.error(`${TAG} scheduling the guardian defenses failed:`, err?.message ?? err);
  }
}

/** Registers the hooks that can change a value or end a pair, plus the player-placed Region note. Handlers drop Foundry's extra args. */
export function registerGuardianDefenseHooks(hooks = globalThis.Hooks, deps = {}) {
  const run = () => scheduleReconcile(deps);
  hooks.on("updateActor", () => run());
  hooks.on("createItem", () => run());
  hooks.on("updateItem", () => run());
  hooks.on("deleteItem", () => run());
  hooks.on("updateToken", () => run());
  hooks.on("deleteToken", () => run());
  hooks.on("updateCombatant", () => run());
  hooks.on("deleteCombatant", () => run());
  hooks.on("createRegion", (region, _options, userId) => onRegionCreated(region, _options, userId));
  hooks.on("createMeasuredTemplate", (template, _options, userId) => onTemplateCreated(template, _options, userId)); // #2857
}

// ---- area effects ------------------------------------------------------------------------------------------------------------

const combatantsOf = (combat) => Array.from(combat?.combatants?.contents ?? combat?.combatants ?? []).filter(Boolean);
const tokenIdOf = (c) => c?.token?.id ?? c?.tokenId ?? null;

/**
 * `targets` plus, once each, the combatant of every live guardian bonded to a host that is in `targets` (the hidden guardian is
 * dropped from targeting, so an area adds it back: "Area effects apply to both the guardian and the host"). The input order is kept;
 * the input itself comes back when nothing is added; a guardian already present is not duplicated; a defeated, dead or free
 * guardian is not added. `asEntry(combatant)` shapes the added entry (default: the combatant; the placement seam wants `{ id, name }`).
 */
export function withBondedGuardians(targets, combat, { asEntry = (c) => c } = {}) {
  try {
    const list = Array.from(targets ?? []);
    const scene = combat?.scene;
    if (!list.length || !scene) return targets;
    const members = combatantsOf(combat);
    const have = new Set(list.map((t) => t?.id));
    const added = [];
    for (const target of list) {
      const hostTokenId = tokenIdOf(members.find((c) => c.id === target?.id));
      if (!hostTokenId) continue;
      for (const guardianToken of guardiansBondedTo(scene, hostTokenId)) {
        const guardian = members.find((c) => tokenIdOf(c) === guardianToken.id);
        if (!guardian || have.has(guardian.id) || guardian.isDefeated || isDowned({ actor: guardian.actor })) continue;
        have.add(guardian.id);
        added.push(asEntry(guardian));
      }
    }
    return added.length ? [...list, ...added] : targets;
  } catch (err) {
    console.error(`${TAG} adding the bonded guardians to an area failed:`, err?.message ?? err);
    return targets;
  }
}

/** The `{ id, name }` shape of a placement's `affected` entries. */
export const placementEntry = (c) => ({ id: c.id, name: c.name });

/**
 * The GM note for a spell Region (`flags.pf2e.origin.type === "spell"`) that contains a bonded host's token centre
 * (`region.testPoint({ x, y, elevation })`): the system targets it, not the module, so the guardian is applied by hand. Null when
 * the Region is not a spell's or contains no such host.
 */
export function playerAreaNote(region, scene) {
  try {
    if (region?.flags?.pf2e?.origin?.type !== "spell" || typeof region.testPoint !== "function" || !scene) return null;
    const grid = scene.grid?.size ?? 100;
    const lines = [];
    for (const host of tokensOf(scene)) {
      if (!host.actor || isDowned(host)) continue;
      const guardians = guardiansBondedTo(scene, host.id).filter((g) => !isDowned(g));
      if (!guardians.length) continue;
      const point = { x: host.x + ((host.width ?? 1) * grid) / 2, y: host.y + ((host.height ?? 1) * grid) / 2, elevation: host.elevation ?? 0 };
      if (region.testPoint(point) !== true) continue;
      lines.push(`${guardians.map(nameOfToken).join(", ")} (bonded to ${nameOfToken(host)})`);
    }
    if (!lines.length) return null;
    const what = region.flags.pf2e.origin.name ? `${region.flags.pf2e.origin.name}` : "A spell area";
    return `${what}: the guardian is also in the area, ${lines.join("; ")}. Area effects apply to both the guardian and its host: apply it to the guardian by hand.`;
  } catch {
    return null;
  }
}

/** `createRegion`: the active GM client whispers once for a spell Region a player (not a GM) placed over a bonded host. Never throws. */
export async function onRegionCreated(region, _options, userId, deps = {}) {
  try {
    const game = globalThis.game;
    if (!game?.users?.activeGM?.isSelf || !region) return;
    if (game.users.get?.(userId)?.isGM !== false) return;
    const note = playerAreaNote(region, region.parent);
    if (!note) return;
    const html = `<p><strong>Guardian Defenses:</strong> ${esc(note)}</p>`;
    if (isRepeat(`region:${region.parent?.id ?? ""}`, html)) return; // #2857: once within WHISPER_DEDUPE_MS, as the template note (a new region id each burst, so the key is the scene)
    await (deps.whisper ?? defaultWhisper)(html);
  } catch (err) {
    console.error(`${TAG} the player-placed area note failed:`, err?.message ?? err);
  }
}

/**
 * #2857: the GM note for a MeasuredTemplate a player placed (`document`: `x`, `y`, `parent` = the scene) that contains a bonded host's token centre. The shape is
 * the canvas object's own (`canvas.templates.get(id).shape.contains(dx, dy)`, template-local pixels: the same read computeAreaPlacements makes); a template with no
 * readable shape is not guessed at (null). Null when no bonded host is inside.
 */
export function templateAreaNote(template, scene) {
  try {
    const shape = globalThis.canvas?.templates?.get?.(template?.id)?.shape;
    if (typeof shape?.contains !== "function" || !scene || !Number.isFinite(template.x) || !Number.isFinite(template.y)) return null;
    const grid = scene.grid?.size ?? 100;
    const lines = [];
    for (const host of tokensOf(scene)) {
      if (!host.actor || isDowned(host)) continue;
      const guardians = guardiansBondedTo(scene, host.id).filter((g) => !isDowned(g));
      if (!guardians.length) continue;
      if (!tokenInArea(shape, { x: template.x, y: template.y }, host, grid)) continue; // #4256: any square of the host's space, as computeAreaPlacements
      lines.push(`${guardians.map(nameOfToken).join(", ")} (bonded to ${nameOfToken(host)})`);
    }
    if (!lines.length) return null;
    return `A placed template: the guardian is also in the area, ${lines.join("; ")}. Area effects apply to both the guardian and its host: apply it to the guardian by hand.`;
  } catch {
    return null;
  }
}

/** #2857: live on Foundry 14.371 a hand-made MeasuredTemplate does NOT fire `createMeasuredTemplate`; pf2e 8.7.2 places spell areas as Regions (`placeRegionFromItem`), covered by `onRegionCreated`. This stays for any template creation that does fire. `createMeasuredTemplate`: the active GM client whispers once (deduped for WHISPER_DEDUPE_MS) for a template a player (not a GM) placed over a bonded host. Never throws. */
export async function onTemplateCreated(template, _options, userId, deps = {}) {
  try {
    const game = globalThis.game;
    if (!game?.users?.activeGM?.isSelf || !template) return;
    if (game.users.get?.(userId)?.isGM !== false) return;
    const scene = template.parent;
    const note = templateAreaNote(template, scene);
    if (!note) return;
    const html = `<p><strong>Guardian Defenses:</strong> ${esc(note)}</p>`;
    if (isRepeat(`template:${scene?.id ?? ""}`, html)) return;
    await (deps.whisper ?? defaultWhisper)(html);
  } catch (err) {
    console.error(`${TAG} the player-placed template note failed:`, err?.message ?? err);
  }
}
