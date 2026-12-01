// #978: the strike-plus ability descriptions the parser and executor tests share.
// Real compendium text (pf2e packs, Monster Core) unless marked synthetic.
export const T = {
  spreadingFlames:
    "<p><strong>Requirements</strong> The living wildfire's last action was a Strike that dealt fire damage</p>\n<hr />\n<p><strong>Effect</strong> The fire flares, dealing @Damage[3d6[fire]] damage to each creature adjacent to that target with a @Check[reflex|dc:19|basic] save.</p>",
  choakingPainReal:
    "<p><strong>Requirements</strong> The mummy's last action was a successful fist Strike</p>\n<hr />\n<p><strong>Effect</strong> The mummy shares the pain of its dying moments with the target of that Strike. That creature takes @Damage[3d8[void]] damage with a @Check[will|dc:24|basic] save. If the creature critically fails the saving throw, it can't speak for 1 round, including to Cast a Spell.</p>",
  // synthetic: Choking Pain's requirement with only the rider-free damage sentence.
  choakingPainTrimmed:
    "<p><strong>Requirements</strong> The mummy's last action was a successful fist Strike</p>\n<hr />\n<p><strong>Effect</strong> That creature takes @Damage[3d8[void]] damage with a @Check[will|dc:24|basic] save.</p>",
  stealShadow:
    "<p><strong>Requirements</strong> The shadow hit a living creature with a shadow hand Strike on its previous action</p>\n<hr />\n<p><strong>Effect</strong> The shadow pulls at the target's shadow, making the creature @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 1}. This is cumulative with other enfeebled conditions from shadows, to a maximum of @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 4}. If this increases a creature's enfeebled value to 3 or more, the target's shadow is separated from its body (see shadow spawn). The enfeebled value from Steal Shadow decreases by 1 every hour.</p>",
  // synthetic: Steal Shadow's requirement with a plain damage effect.
  livingHit:
    "<p><strong>Requirements</strong> The shadow hit a living creature with a shadow hand Strike on its previous action</p>\n<hr />\n<p><strong>Effect</strong> The shadow drains the target, dealing @Damage[2d6[void]] damage to that creature with a @Check[will|dc:20|basic] save.</p>",
  thrashMukradi:
    "<p>The mukradi Strikes once against each creature in its reach. It can make one of these Strikes with each of its maws, one with its tail lash, and the rest with its legs. Each attack takes a –2 circumstance penalty and counts toward the mukradi's multiple attack penalty, but the multiple attack penalty doesn't increase until after all the attacks are made.</p>",
  thrashWorm:
    "<p>The worm makes a Strike once against each creature in its reach. It can Strike up to once with its jaws, up to once with its stinger, and any number of times with its body. Each attack counts toward the worm's multiple attack penalty, but the multiple attack penalty doesn't increase until after it makes all the attacks.</p>",
  // synthetic: Wind Strike's Strike clause and on-hit rider with an inline save
  // (the real card lists per-degree damage, outside the degree grammar).
  windStrikeInline:
    "<p>The cloud giant makes a Strike with its ranseur. On a hit, the target takes an additional @Damage[4d8[bludgeoning]] damage and is @UUID[Compendium.pf2e.conditionitems.Item.Deafened] for 1 minute. Whether or not the Strike hits, each non-cloud giant creature within a @Template[emanation|distance:20] must succeed at a @Check[fortitude|dc:30] save or be knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone].</p>",
  windStrikeReal:
    "<p>The cloud giant Strikes a creature with their ranseur, surrounded in a roar of rushing air. On a hit, the target takes an additional 4d8 bludgeoning damage and is @UUID[Compendium.pf2e.conditionitems.Item.Deafened] for 1 minute. Whether or not the Strike hits, each non-cloud giant within a @Template[emanation|distance:20], including the target of the Strike, is buffeted by roaring winds and must attempt a @Check[fortitude|dc:30|options:area-effect,damaging-effect,inflicts:deafened,inflicts:prone] saving throw.</p>\n<hr />\n<p><strong>Critical Success</strong> The creature is unaffected.</p>\n<p><strong>Success</strong> The creature takes @Damage[2d8[sonic]|options:area-damage] damage.</p>\n<p><strong>Failure</strong> The creature takes @Damage[4d8[sonic]|options:area-damage] damage and is deafened until the end of its next turn.</p>",
  windStrikeBlocks:
    "<p>The cloud giant makes a ranseur Strike. Whether or not the Strike hits, each creature within a @Template[emanation|distance:20] must attempt a @Check[fortitude|dc:30] saving throw.</p>\n<hr />\n<p><strong>Critical Success</strong> The creature is unaffected.</p>\n<p><strong>Success</strong> The creature is unaffected.</p>\n<p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Deafened] for 1 minute.</p>",
  suckBloodStrike:
    "<p>The chupacabra makes a bite Strike. If it hits, the chupacabra gains the @UUID[Compendium.pf2e.conditionitems.Item.Quickened] condition for 1 minute and can use the extra action only for Strike and Stride actions.</p>",
  suckBloodReal:
    "<p><strong>Requirements</strong> The chupacabra has a creature @UUID[Compendium.pf2e.conditionitems.Item.Grabbed]</p>\n<hr />\n<p><strong>Effect</strong> The chupacabra sucks blood from the grabbed creature. The chupacabra gains the @UUID[Compendium.pf2e.conditionitems.Item.Quickened] condition for 1 minute and can use the extra action only for Strike and Stride actions.</p>\n<p>A chupacabra can't Suck Blood again while it is quickened in this way.</p>",
  acBonusStrike:
    "<p>The hippocampus makes a tail Strike. If it hits, the hippocampus gains a +2 circumstance bonus to AC until the start of its next turn.</p>",
  hungryFlurry:
    "<p>The flytrap makes four leaf Strikes at a -2 penalty, each against a different target. These attacks count toward the flytrap's multiple attack penalty, but the multiple attack penalty doesn't increase until after it makes all its attacks.</p>",
  pullApart:
    "<p>The mukradi makes two Strikes with different maws against the same target. If both hit, the target takes an extra @Damage[(2d12+13)[slashing]] damage, with a @Check[fortitude|dc:36|basic] save. On a critical failure, the creature is torn to pieces and dies.</p>\n<p>The mukradi's multiple attack penalty increases only after all the attacks are made.</p>",
  // synthetic: the same shape with only a flat all-hit rider.
  flatRider:
    "<p>The mukradi makes two Strikes with different maws against the same target. If both hit, the target takes an extra @Damage[2d6[slashing]] damage.</p>\n<p>The mukradi's multiple attack penalty increases only after all the attacks are made.</p>",
};
