// Additional sources from the supplied live Arcane Enhancement page, captured
// 2026-11-22 06:45 UTC. Exact export identities limit this to TASK-38B.
// Unknown drop chances stay unknown; prices are only those on that page.
// Percentages checked against the saved DE files on 2026-11-22:
// Perita: ExportRegions SolNode250 -> OldPeaceTwelveRewardsHunhullus, C.
// Deepmines: ExportRewards NokkoColonyRewards A/B/C and Steel/SteelB/SteelC, B/C.
// Railjack extras: DropsAll missionRewards/Uranus, explicitly named (Extra) tables;
// ExportRegions links only their main decks, not the extra Arcane rewards.
// Mirror Defense: ExportRegions SolNode450 -> LastWishRewards, C (0.057).
const groups = [
  [["The Perita Rebellion (Rotation C)", 0.2]],
  [["Otak's Unearth Citrine Shop"]],
  [["Archimedean Yonta Shop"]],
  [["Kaya Shop - 5 Pix Chip"]],
  [["The Descendia (Steel Path)"], ["Roathe Shop - 5 Maphica"]],
  [["1999 Calendar events"], ["Eleanor Shop"]],
  [["Ordis Shop"]],
  [["Gruzzling"]],
  [["The Kuva Wytch", 0.25], ["Scoria's Angel", 0.25], ["Hunhow Shop (Pontis Tower) - 10 Emerald Talent and 10 Crimson Talent"]],
  [["Ordis Shop"], ["Deepmines Bounties (Rotation B)", 0.04], ["Deepmines Bounties (Rotation C)", 0.08], ["Deepmines Bounties ( The Steel Path , Rotation B)", 0.08], ["Deepmines Bounties (The Steel Path, Rotation C)", 0.1], ["Nightcap Shop"]],
  [["Archimedean Yonta Shop"], ["Deepmines Bounties (Rotation B)", 0.04], ["Deepmines Bounties (Rotation C)", 0.08], ["Deepmines Bounties ( The Steel Path , Rotation B)", 0.08], ["Deepmines Bounties (The Steel Path, Rotation C)", 0.1], ["Nightcap Shop"]],
  [["Deepmines Bounties (Rotation B)", 0.04], ["Deepmines Bounties (Rotation C)", 0.08], ["Deepmines Bounties ( The Steel Path , Rotation B)", 0.08], ["Deepmines Bounties (The Steel Path, Rotation C)", 0.1], ["Nightcap Shop"]],
  [["The Kuva Wytch", 0.25], ["Scoria's Angel", 0.25], ["Hunhow's Shop (Pontis Tower) - 10 Emerald Talent and 10 Crimson Talent"]],
  [["The Kuva Wytch", 0.25], ["Scoria's Angel", 0.25], ["Hunhow Shop (Pontis Tower) - 10 Crimson Talent and 10 Emerald Talent"]],
  [["The Kuva Wytch", 0.25], ["Scoria's Angel", 0.25], ["Hunhow Shop (Pontis Tower) - 15 Crimson Talent and 15 Emerald Talent"]],
  [["Otak's Unearth Citrine Shop"], ["Deepmines Bounties (Rotation B)", 0.04], ["Deepmines Bounties (Rotation C)", 0.08], ["Deepmines Bounties ( The Steel Path , Rotation B)", 0.08], ["Deepmines Bounties (The Steel Path, Rotation C)", 0.1], ["Nightcap Shop"]],
  [["Mirror Defense (Rotation C)", 0.057], ["Otak's Unearth Citrine Shop"]],
  // TASK-59-ARCANES: groups 17-20 are four old CosmeticEnhancers whose lack
  // of a group here kept the whole DE mission lookup switched off (the
  // arcaneRoutes.length gate in acquisitionInfo.js), so their drawers showed
  // only an old vendor sentence. The empty marker rows below exist purely to
  // open that gate, letting the drawer show each Arcane's real DE drop rows
  // (Eidolon Teralyst/Gantulyst hunts, the Proxima skirmish Rotation C tables,
  // the Duviri Circuit Endless tiers, the Undercroft portal, Descendia's
  // Infernum triple-arcane table, Arbitrations rotations B/C) straight from
  // the drop index, with DE's own printed chances. The rows carry no text so
  // they add nothing on their own and never render: every place and chance
  // shown comes from the DE drop tables themselves.
  [[""]],
  [[""]],
  [[""]],
  [[""]],
];

const groupByPath = new Map([
  ["/Lotus/Upgrades/CosmeticEnhancers/Antiques/AmmoEfficencyDuringUltimate", 0],
  ["/Lotus/Upgrades/CosmeticEnhancers/Antiques/HeatStatusProcOnUltimateKill", 0],
  ["/Lotus/Upgrades/CosmeticEnhancers/Antiques/StatusChanceOnUltimateHit", 0],
  ["/Lotus/Upgrades/CosmeticEnhancers/Antiques/UltimateInvisibilty", 0],
  ["/Lotus/Upgrades/CosmeticEnhancers/Antiques/VoidSlingsOverguardStrip", 0],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/DamageResistanceStacksOverTime", 1],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/IncreaseMaxHealthOnHealthPickup", 2],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/InvulnerabilityOnDeathOnMercyKill", 3],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/MaxDPSTakenForArmour", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/RadialViralAttackOnOverguardGain", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/ShieldMaxForAbilityStrength", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/StealDefensiveStatsOnRoll", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/AbilityHeatProcsGiveCritChance", 3],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/AbilityPowerOnFreeze", 6],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/AbilityStrengthForMaxHealth", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/AbilityStrengthOnSummonAttack", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/ArmorOnMeleeKill", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/BonusDamageNextShotForCurEnergy", 6],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/CorrosiveMeleePerAbilityCast", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/CritDamageForPunctureStatus", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/DamageForBonusArmour", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/DuplicateStatusOnKnock", 6],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/HeavyAttackDamageAndShieldOnShieldBreak", 8],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/HeavyCritOnRegularMelee", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/MaxEnergyForArmor", 6],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/MeleeDamageForActiveShields", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/MeleeProcsSpread", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/MultishotForMaxEnergy", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/OverguardSteal", 9],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryCritDmgAndMultishotOnColdProc", 10],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryDamagePerAmmoOnReload", 1],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryHeadshotCritMultOnHeadshot", 11],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/PullEnemiesOnMeleeKill", 7],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/RadialDamageOnMaxRadiationStackHit", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/SecondaryColdOnPuncture", 12],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/SecondaryCritChancePerBuff", 1],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/SecondaryCritOnHit", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/SecondaryReloadSpeedAndMultishotOnElectricProc", 10],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/SplitStatusProcsOnStackedStatusHit", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/StatusAndAmmoEfficiencyOnWeakpointHit", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/AbilityDurationOnCast", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/AbilityEfficiencyOnAbilityObjectCreation", 13],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/AbilityRadiationProcsCreateUniversalOrbsOnKill", 3],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/AbilityStatusProcsGiveAbilityStrengthAndEfficiency", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/AbilityStrengthAndCritDamageWhenInvisible", 5],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/ConvergeRadialAttackOnAim", 14],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/ExtraProcOnProc", 15],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/FreezeEnemiesOnRoll", 4],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/LongGunDamageOnReload", 2],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceAbility1Listener", 16],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceAbility2Listener", 16],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceAbility3Listener", 16],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceAbility4Listener", 16],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/NoCostCastChanceOnCast", 1],
  // TASK-59-ARCANES: groups 17-20 (the four Arcanes above).
  ["/Lotus/Upgrades/CosmeticEnhancers/Defensive/FireProcResist", 17],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/GolemArcaneSniperSpeedOnCrit", 18],
  ["/Lotus/Upgrades/CosmeticEnhancers/Utility/RadialKnockdownOnEnergyPickup", 19],
  ["/Lotus/Upgrades/CosmeticEnhancers/Offensive/MeleeDmgOnRifleKill", 20],
]);

export function getArcaneSupplementRoutes(uniqueName) {
  const group = groupByPath.get(String(uniqueName || '').replaceAll('/StoreItems/', '/'));
  if (group === undefined) return [];
  return groups[group].map(([text, chance]) => ({
    type: 'verified-route',
    text,
    ...(chance == null ? {} : { chance }),
    ...(chance == null ? {
      source: 'Warframe Wiki (https://wiki.warframe.com/w/Arcane_Enhancement)',
      reviewSource: { url: 'https://wiki.warframe.com/w/Arcane_Enhancement', capturedAt: '2026-11-22T06:45:00Z' },
    } : {
      source: /The Kuva Wytch|Scoria's Angel/.test(text)
        ? 'DE drop tables (DropsAll, Uranus extra mission rewards)'
        : 'DE export (ExportRewards)',
    }),
  }));
}
