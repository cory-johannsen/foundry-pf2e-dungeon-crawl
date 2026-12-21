/**
 * #2270: the end conditions of the troop-defence effects. Commanding Shout is auditory ("as long as the troop is within earshot"), so its effect ends
 * for a creature that becomes Deafened (`endsWhenDeafened`); Raise Defenses (added with the adjacency end) ends when the two creatures are no longer
 * adjacent (`endsWhenNotAdjacent`). The reviewed table entries ask for them; applyNpcAllyEffect stamps them on the effect it creates, and
 * troop-defence-hooks.mjs acts on them. Pure: no Foundry globals, no imports (the module id is repeated, as in the other pure table files).
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const ENDS_WHEN_DEAFENED = "endsWhenDeafened";
export const ENDS_WHEN_NOT_ADJACENT = "endsWhenNotAdjacent";
/** #3224: the effect flag of a conditional while-adjacent effect (the Ninth Army Bodyguard's Defense): `{ sourceTokenId, targetTokenId, active, on }`.
 * `active` is the boolean record; `on` (0 / 1) is what the effect's RollOption rule reads. pf2e resolves `{item|flags...}` to a STRING, "false" is
 * truthy to the RollOption's `!!value`, but a digit string is parsed to a number, so only a numeric flag can switch the bonus off. */
export const WHILE_ADJACENT = "whileAdjacent";
/** #3224: the roll option the RollOption rule sets while the toggle is on and the +2 FlatModifier's predicate names. */
export const WHILE_ADJACENT_OPTION = "bodyguard-defence-active"; // AI tuning or reading, dispatcher to accept (a name only; any unused slug works)

/** `source` (an effect's creation data) with the end flags its table entry's `params` ask for. `endsWhenNotAdjacent` records both token ids on an effect
 * given to a creature OTHER than the user (a self-targeted one has no adjacency to keep and ends only with its own duration). Returns `source`
 * unchanged when it asks for none. */
export function withEndFlags(source, params, combatant, target) {
  const flags = {};
  if (params?.endsWhenDeafened === true) flags[ENDS_WHEN_DEAFENED] = true;
  const sourceTokenId = combatant?.token?.id;
  const targetTokenId = target?.token?.id;
  if (params?.endsWhenNotAdjacent === true && target !== combatant && sourceTokenId && targetTokenId && sourceTokenId !== targetTokenId) {
    flags[ENDS_WHEN_NOT_ADJACENT] = { sourceTokenId, targetTokenId };
  }
  if (params?.whileAdjacent === true && target !== combatant && sourceTokenId && targetTokenId && sourceTokenId !== targetTokenId) {
    flags[WHILE_ADJACENT] = { sourceTokenId, targetTokenId, active: false, on: 0 }; // off until syncWhileAdjacent finds the pair adjacent and the source able to act
    source = withWhileAdjacentRules(source);
  }
  if (!Object.keys(flags).length) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], ...flags } } };
}

/** #3224: `source` with the +2 AC FlatModifier(s) gated on the roll option and the RollOption rule that reads the numeric `on` flag. */
function withWhileAdjacentRules(source) {
  const rules = (source.system?.rules ?? []).map((r) => (r?.key === "FlatModifier" && r.selector === "ac" ? { ...r, predicate: [...(r.predicate ?? []), WHILE_ADJACENT_OPTION] } : r));
  rules.push({ key: "RollOption", domain: "all", option: WHILE_ADJACENT_OPTION, value: `{item|flags.${MODULE_ID}.${WHILE_ADJACENT}.on}` });
  return { ...source, system: { ...source.system, rules } };
}

/** The ids of `actor`'s live effects flagged to end when it becomes Deafened. */
export function endsWhenDeafenedIds(actor) {
  return Array.from(actor?.itemTypes?.effect ?? [])
    .filter((e) => e?.flags?.[MODULE_ID]?.[ENDS_WHEN_DEAFENED] === true)
    .map((e) => e.id);
}

/**
 * Removes every effect flagged `endsWhenNotAdjacent` on the scene's tokens whose two tokens are no longer adjacent (`isAdjacent(a, b)`, the
 * module's footprint-aware one-square test, is injected) or one of which is gone. `tokenId` limits the check to the records naming that token (an
 * `updateToken` move); without it every record is checked (a turn boundary). Returns the number removed; idempotent (a removed effect is not found
 * again) and never throws.
 */
export async function endAdjacencyEffects(scene, { isAdjacent, tokenId = null } = {}) {
  let removed = 0;
  try {
    const tokens = Array.from(scene?.tokens ?? []);
    const tokenById = (id) => (typeof scene.tokens.get === "function" ? scene.tokens.get(id) : tokens.find((t) => t.id === id)) ?? null;
    for (const token of tokens) {
      try {
        const actor = token?.actor;
        const due = [];
        for (const effect of Array.from(actor?.itemTypes?.effect ?? [])) {
          const record = effect?.flags?.[MODULE_ID]?.[ENDS_WHEN_NOT_ADJACENT];
          if (!record?.sourceTokenId || !record.targetTokenId) continue;
          if (tokenId && record.sourceTokenId !== tokenId && record.targetTokenId !== tokenId) continue;
          const a = tokenById(record.sourceTokenId);
          const b = tokenById(record.targetTokenId);
          if (!a || !b || !isAdjacent(a, b)) due.push(effect.id);
        }
        if (due.length) {
          await actor.deleteEmbeddedDocuments("Item", due);
          removed += due.length;
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #2270: ending an adjacency effect failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: checking adjacency effects failed:`, err?.message ?? err);
  }
  return removed;
}

/**
 * #3224: re-evaluates every effect flagged `whileAdjacent` on the scene's tokens. The +2 is on while the source token (the bodyguard) is adjacent to the
 * target token (`isAdjacent(a, b)`, injected) and can act (`cannotAct(sourceToken)`, injected, true = cannot); the effect itself stays for its full
 * duration, so a pair that separates and re-adjoins gets the bonus back. `active` and `on` are written together (either one differing counts as a
 * change). An effect whose source or target token is gone is removed. `tokenId` limits the check to the records naming that token. Returns the number of
 * effects whose flag changed; idempotent and never throws.
 */
export async function syncWhileAdjacent(scene, { isAdjacent, cannotAct, tokenId = null } = {}) {
  let changed = 0;
  try {
    const tokens = Array.from(scene?.tokens ?? []);
    const tokenById = (id) => (typeof scene.tokens.get === "function" ? scene.tokens.get(id) : tokens.find((t) => t.id === id)) ?? null;
    for (const token of tokens) {
      try {
        const actor = token?.actor;
        const gone = [];
        for (const effect of Array.from(actor?.itemTypes?.effect ?? [])) {
          const record = effect?.flags?.[MODULE_ID]?.[WHILE_ADJACENT];
          if (!record?.sourceTokenId || !record.targetTokenId) continue;
          if (tokenId && record.sourceTokenId !== tokenId && record.targetTokenId !== tokenId) continue;
          const a = tokenById(record.sourceTokenId);
          const b = tokenById(record.targetTokenId);
          if (!a || !b) {
            gone.push(effect.id);
            continue;
          }
          const active = Boolean(isAdjacent(a, b)) && !cannotAct(a);
          if (record.active === active && record.on === (active ? 1 : 0)) continue;
          try {
            await effect.update({ [`flags.${MODULE_ID}.${WHILE_ADJACENT}.active`]: active, [`flags.${MODULE_ID}.${WHILE_ADJACENT}.on`]: active ? 1 : 0 });
            changed += 1;
          } catch (err) {
            console.error(`${MODULE_ID} | #3224: updating a while-adjacent effect failed:`, err?.message ?? err);
          }
        }
        if (gone.length) {
          await actor.deleteEmbeddedDocuments("Item", gone);
          changed += gone.length;
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #3224: syncing a while-adjacent effect failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3224: checking while-adjacent effects failed:`, err?.message ?? err);
  }
  return changed;
}
