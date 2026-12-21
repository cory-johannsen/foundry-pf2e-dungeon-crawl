/**
 * #1350: a timed NPC-ability condition ("Confused for 1 minute") is tracked in the combat's `npcAbilityExpiry` flag with both a round/turn
 * limit and a world-clock limit (`expiresAtWorldTime`). The sweep runs on a turn or round change; this registers the other trigger, the
 * world clock moving (a time advance with no turn change), so the condition ends when the minute does. Active GM only. Never throws.
 */
export function registerNpcConditionClockHooks(hooks, { sweep, combats, isActiveGM }) {
  hooks.on("updateWorldTime", async () => {
    try {
      if (!isActiveGM()) return;
      for (const combat of Array.from(combats() ?? [])) {
        try {
          await sweep(combat);
        } catch (err) {
          console.error("pf2e-dungeon-crawl | #1350: the world-clock condition sweep failed:", err?.message ?? err);
        }
      }
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #1350: the world-clock condition hook failed:", err?.message ?? err);
    }
  });
}
