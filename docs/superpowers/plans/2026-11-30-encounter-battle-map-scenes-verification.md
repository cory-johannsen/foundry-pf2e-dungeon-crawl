# Encounter battle-map scenes: live verification checklist (#1296)

Before starting: copy `.env` into the worktree, and compare the live world's module version against `module.json` (0.97.0).

- [ ] Option off: Generate Encounter behaves as before (no scene, no moves).
- [ ] Use Environment, single force: scene created, everyone lands on it.
- [ ] Use Environment, three forces: all forces placed, opposite edges from the party.
- [ ] Named map: that exact map is used.
- [ ] Manual start: Combat created unstarted; GM rolls initiative in the tracker and the fight resolves normally.
- [ ] Automatic start: combat starts at once.
- [ ] End one fight by victory: loot and XP appear on the party only, everyone returns to the original scene, temporary scene is gone.
- [ ] End one fight by deleting the Combat by hand: everyone returns, no XP or loot, temporary scene is gone.
- [ ] Party and enemies sit on opposite edges in every run.

## Extra checks

- [ ] Placement on water/roof-edged maps: city-gate-bridge (vertical), harbor-dockside (horizontal), the swamp maps, coastal-cliff-road. No token lands on water, roof or void.
- [ ] The PF2e party actor accepts `inventory.addCoins` and item creation (coins and looted items show on the party sheet).
- [ ] `scene.activate()` moves every connected player to the temporary scene.
- [ ] A combat deleted by hand returns everyone (players and GM) to the origin scene.

After the checks pass, remove the `verification` label from #1296 and close it.
