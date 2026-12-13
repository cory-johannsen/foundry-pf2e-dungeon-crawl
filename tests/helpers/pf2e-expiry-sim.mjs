// #2703: a small stand-in for the two pf2e 8.7.2 behaviours a timed Fatigued relies on, copied from the system source
// (/srv/foundry/data/Data/systems/pf2e/pf2e.mjs): calculateRemainingDuration (effect expiry on world time), the
// in-memory GrantItem condition (added to actor.conditions while its effect is not expired, flagged grantedBy) and
// EffectTracker.refresh (deleting expired effects on a world-time update). The actor's own `conditions` becomes a
// computed view: persisted conditions (increaseCondition) plus the in-memory granted ones.
import { vi } from 'vitest';
import { collectionOf } from './rage-harness.mjs';

export const FATIGUED_UUID = 'Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw';
const UNIT = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };

/** pf2e's calculateRemainingDuration (line 47412): `combatant` is game.combat.combatant, or null out of combat. */
export function remainingDuration(effect, worldTime, combatant = null) {
  const d = effect.system.duration;
  if (d.unit === 'unlimited') return { expired: false, remaining: Infinity };
  const n = effect.system.start.value;
  const o = d.value * (UNIT[d.unit] ?? 0);
  const s = !combatant && o === 0 && d.unit === 'rounds' && ['turn-end', 'round-end'].includes(d.expiry ?? '') ? 1 : 0;
  const c = n + o + s - worldTime;
  const out = { remaining: c, expired: c <= 0 };
  if (c === 0 && combatant?.actor) {
    const t = effect.system.start.initiative ?? 0;
    const i = combatant.initiative ?? 0;
    const origin = effect.parent;
    out.expired = d.expiry === 'turn-start' ? t === i && combatant.actor === origin : d.expiry === 'turn-end' ? i < t : d.expiry === 'round-end' && c <= 0 && worldTime > n;
  }
  return out;
}

/**
 * Wires `actor` (a rage-harness actor) to the sim. `state` is the harness state (state.worldTime is game.time.worldTime).
 * `shape`: 'plain' (conditions is an Array) or 'live' (a Collection-like). Returns { tick, fatigued, persisted }.
 */
export function installExpirySim(actor, state, { shape = 'plain', combatant = null } = {}) {
  const persisted = [];
  const expiredNow = (e) => remainingDuration(e, state.worldTime, combatant).expired;
  const granted = () => actor.effects
    .filter((e) => !expiredNow(e))
    .flatMap((e) => (e.system.rules ?? [])
      .filter((r) => r.key === 'GrantItem' && r.inMemoryOnly === true && r.uuid === FATIGUED_UUID)
      .map(() => ({ slug: 'fatigued', id: `granted-${e.id}`, grantedBy: { id: e.id, onDelete: 'cascade' }, flags: { pf2e: { grantedBy: { id: e.id, onDelete: 'cascade' } } } })));
  const view = () => [...persisted, ...granted()];
  Object.defineProperty(actor, 'conditions', { configurable: true, get: () => (shape === 'live' ? collectionOf(view()) : view()) });
  actor.getCondition = (slug) => view().find((c) => c.slug === slug) ?? null;
  // pf2e's increaseCondition (line 34196) looks in itemTypes.condition: an in-memory granted condition is not there
  actor.increaseCondition = vi.fn(async (slug) => { if (!persisted.some((c) => c.slug === slug)) persisted.push({ slug }); });
  const create = actor.createEmbeddedDocuments;
  actor.createEmbeddedDocuments = vi.fn(async (type, sources) => {
    const docs = await create(type, sources);
    for (const doc of docs) doc.system.start ??= { value: state.worldTime, initiative: null }; // pf2e stamps the start on creation
    return docs;
  });
  return {
    persisted,
    /** The world-time update hook: EffectTracker.refresh deletes every expired effect. */
    tick: async () => {
      const gone = actor.effects.filter(expiredNow).map((e) => e.id);
      if (gone.length) await actor.deleteEmbeddedDocuments('Item', gone);
    },
    fatigued: () => Array.from(actor.conditions).filter((c) => c.slug === 'fatigued'),
  };
}
