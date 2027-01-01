import { exploredCount, sectorsSailed } from '@/systems/OpenSeaSystem';
import campaignData from '@/data/campaign.json';
import { sunkTotal } from '@/systems/ShipRecordSystem';
import { designTier, mainGunCount } from '@/systems/DesignSystem';
import { heldAreas, parseSeaControl } from '@/systems/SeaControlSystem';
import { airHeldBy, regionsHeldBy, suppliedBy } from '@/utils/SeaControlView';
import ijn from '@/data/ships/ijn.json';
import usn from '@/data/ships/usn.json';
import km from '@/data/ships/km.json';
import rn from '@/data/ships/rn.json';
import fr from '@/data/ships/fr.json';
import su from '@/data/ships/su.json';
import rm from '@/data/ships/rm.json';
import { IShipData } from '@/types/Ship';
import { ShipClass } from '@/types/ShipClass';
import { ICampaignData } from '@/types/Campaign';
import { IMedal } from '@/types/Record';
import { theaterProgress } from '@/systems/CampaignSystem';
import { shipClasses } from '@/systems/ShipOrder';
import { shipTypeCode } from '@/systems/Numbering';
import { midClass } from '@/systems/ShipKind';
import { TECH_LEVELS, TECH_TREE } from '@/systems/ResearchSystem';
import { earnedTraits, levelForXp } from '@/systems/CaptainSystem';
import { rankOf } from '@/systems/RankSystem';
import { theaterStep } from '@/systems/DifficultyCurve';
import { holdCap } from '@/systems/FacilitySystem';
import { dockTotal, openBaseCount } from '@/systems/BaseSystem';
import { atHoldCap } from '@/systems/ResourceSystem';
import { awardMedals, IMedalContext, newMedals } from '@/systems/RecordSystem';
import type { ISave } from './ProgressStore';
import { IWallet } from '@/types/Progression';
import { addGold, GOLD_PER_MEDAL } from '@/systems/GoldSystem';
import { ownSuperweapons } from '@/systems/SuperweaponSystem';
import { developableModels, isDeveloped } from '@/systems/AircraftSystem';
import { groundKillStats } from '@/systems/GroundSystem';
import { techLevel, techPoints } from '@/systems/FleetTechSystem';

const CAMPAIGN = campaignData as ICampaignData;
/** Carrier ids of every navy, for the 機動部隊編成章 (#204) */
/** Each class of two or more ships (#85, real sisters too since #246), per nation: every ship id of the class. */
const CLASSES: Record<string, string[][]> = {};
/** Ship id → its 通し番号 type (#249), for the 艦種章 */
const SHIP_TYPE = new Map<string, number>();
/** Ship id → its 中分類 (#260), for the 艦種分類章 */
const SHIP_MID = new Map<string, string>();
/** Each ship's class, for the 艦隊技術 (#56) */
const SHIP_CLASS = new Map<string, ShipClass>();
/** Escorts (海防艦・護衛駆逐艦), for the 海防艦隊章 (#260) */
const ESCORTS = new Set<string>();
/** The last level of every research branch (#298), for the 研究の極み章 */
const TOP_RESEARCH = TECH_TREE.filter((n) => n.level === TECH_LEVELS).map((n) => n.id);
for (const d of [ijn, usn, km, rn, fr, su, rm]) {
  const ships = d.ships as IShipData[];
  for (const g of shipClasses(ships).filter((c) => c.ships.length > 1)) (CLASSES[ships[0].nation] ??= []).push(g.ships.map((s) => s.id));
  for (const s of ships) {
    SHIP_TYPE.set(s.id, shipTypeCode(s));
    SHIP_MID.set(s.id, midClass(s));
    SHIP_CLASS.set(s.id, s.shipClass);
    if (s.subtype === 'Escort' || s.subtype === 'EscortDestroyer') ESCORTS.add(s.id);
  }
}
const OWN_SUPERWEAPONS = new Set(ownSuperweapons().map((s) => s.id));
/** 架空艦 (#309) of every navy, for the 計画艦章 */
const PLANNED = new Set([ijn, usn, km, rn, fr, su, rm].flatMap((d) => (d.ships as IShipData[]).filter((s) => s.fictional).map((s) => s.id)));
const CARRIERS = new Set([ijn, usn, km, rn, fr, su, rm].flatMap((d) => (d.ships as IShipData[]).filter((s) => s.shipClass === ShipClass.Carrier).map((s) => s.id)));

/**
 * What the medals (#92) look at beyond the record, over every nation the admiral has played: lifetime quest-event
 * totals are summed, collections (ships, research, captains) count the best nation.
 */
export function medalContext(save: Pick<ISave, 'nations'> & { wallet?: IWallet; record?: Pick<ISave['record'], 'encountered'> }): IMedalContext {
  const nations = Object.entries(save.nations).filter(([, np]) => np !== undefined);
  const totals: Record<string, number> = {};
  const theaters = new Set<string>();
  const groundSeen = new Set<string>();
  const ctx: Required<Omit<IMedalContext, 'totals' | 'clearedTheaters' | 'goldEarned'>> = {
    areasCleared: 0, areasS: 0, shipsOwned: 0, researchDone: 0, captains: 0, captainLevel: 0, captainSinks: 0, carriersOwned: 0, maxDocks: 0, fullStock: 0, steelCap: 0, supplyLevel: 0, basesOpen: 0, farthestSea: 0, classesComplete: 0, expeditionKinds: 0, equipmentKinds: 0, ownSuperweapon: 0, aircraftComplete: 0, aircraftDeveloped: 0, worldBest: 0, openSeaSectors: 0, openSeaExplored: 0, theatersEntered: 0, discoveries: 0, groundTotal: 0, groundKinds: 0, shipTypes: 0, techLevels: 0, captainTraits: 0, midClasses: 0, escortsOwned: 0, researchTop: 0, parallelFacilities: 0, facilityLevels: 0, nationsPlayed: nations.length, rankIndex: 0, focusDone: 0, plannedOwned: 0, designsDrawn: 0, designsOwned: 0, twinMainDesigns: 0, designStage: 0, equipStarsMax: 0, foreignOwned: 0, shipsKnown: 0, seasHeld: 0, regionsHeld: 0, airHeld: 0, suppliedRegions: 0, outposts: 0, waysDone: 0, bestShipSinks: 0,
  };
  for (const [nation, np] of nations) {
    if (!np) continue;
    for (const [k, v] of Object.entries(np.quests?.totals ?? {})) totals[k] = (totals[k] ?? 0) + (v ?? 0);
    for (const t of CAMPAIGN.theaters) {
      if (theaterProgress(CAMPAIGN, t.id, np.campaign) < 1) continue;
      theaters.add(t.id);
      ctx.farthestSea = Math.max(ctx.farthestSea, (theaterStep(nation, t.id) ?? -1) + 1);
    }
    ctx.areasCleared += np.campaign.length;
    ctx.areasS += Object.values(np.areaRanks ?? {}).filter((r) => r === 'S').length;
    ctx.shipsOwned = Math.max(ctx.shipsOwned, np.ships.length);
    const byBase: Record<string, number> = {};
    for (const j of np.facilityJobs ?? []) byBase[j.base] = (byBase[j.base] ?? 0) + 1;
    ctx.parallelFacilities = Math.max(ctx.parallelFacilities, ...Object.values(byBase), 0);
    // The pooled docks of every open base (#281).
    ctx.maxDocks = Math.max(ctx.maxDocks, dockTotal({ ...np, nation, baseDocks: np.baseDocks ?? {} }));
    // Holding cap (#221): the steel cap the mills reached, and whether every resource is full.
    const cap = holdCap(np.facilities ?? {});
    ctx.steelCap = Math.max(ctx.steelCap, cap.steel);
    if (np.resources && atHoldCap(np.resources, cap)) ctx.fullStock = 1;
    // The four resource facilities together (#190): the weakest one counts.
    const supply = (['fuelTank', 'ammoDepot', 'steelMill', 'airBase'] as const).map((id) => Object.values(np.facilities ?? {}).reduce((s, lv) => s + (lv?.[id] ?? 0), 0));
    ctx.supplyLevel = Math.max(ctx.supplyLevel, Math.min(...supply));
    ctx.basesOpen = Math.max(ctx.basesOpen, openBaseCount(nation, { ...np, nation }));
    ctx.classesComplete = Math.max(ctx.classesComplete, (CLASSES[nation] ?? []).filter((ids) => ids.every((id) => np.ships.includes(id))).length);
    // Expeditions sent remember their group (#337), one entry an expedition.
    ctx.expeditionKinds = Math.max(ctx.expeditionKinds, Object.keys(np.expeditionGroups ?? {}).length);
    ctx.shipTypes = Math.max(ctx.shipTypes, new Set(np.ships.map((id) => SHIP_TYPE.get(id)).filter((t) => t !== undefined)).size);
    ctx.midClasses = Math.max(ctx.midClasses, new Set(np.ships.map((id) => SHIP_MID.get(id)).filter((t) => t !== undefined)).size);
    // 艦隊技術 (#56): every class's level added up, best nation.
    ctx.techLevels = Math.max(ctx.techLevels, Object.values(techPoints(np, (id) => SHIP_CLASS.get(id))).reduce((sum, n) => sum + techLevel(n), 0));
    ctx.escortsOwned = Math.max(ctx.escortsOwned, np.ships.filter((id) => ESCORTS.has(id)).length);
    // 0.0.48: equipment held (#55), the own superweapon (#148), every carrier model (#87), ground weapons (#251).
    const fitted = Object.values(np.upgrades ?? {}).flat();
    ctx.equipmentKinds = Math.max(ctx.equipmentKinds, new Set([...Object.keys(np.equipment ?? {}).filter((id) => (np.equipment[id] ?? 0) > 0), ...fitted]).size);
    ctx.ownSuperweapon = Math.max(ctx.ownSuperweapon, np.ships.some((id) => OWN_SUPERWEAPONS.has(id)) ? 1 : 0);
    const models = developableModels(nation);
    ctx.worldBest = Math.max(ctx.worldBest, np.world?.best ?? 0);
    // 本当のオープンワールド (#445): the distance sailed adds up over every navy; the chart counts the best one.
    if (np.openSea) {
      ctx.openSeaSectors += sectorsSailed(np.openSea);
      ctx.openSeaExplored = Math.max(ctx.openSeaExplored, exploredCount(np.openSea.explored));
      ctx.theatersEntered = Math.max(ctx.theatersEntered, np.openSea.theaters?.length ?? 0);
      ctx.discoveries = Math.max(ctx.discoveries, np.openSea.found?.length ?? 0);
    }
    ctx.aircraftDeveloped += models.filter((m) => (np.aircraftDev ?? []).includes(m.id)).length;
    ctx.aircraftComplete = Math.max(ctx.aircraftComplete, models.length > 0 && models.every((m) => isDeveloped({ aircraftDev: np.aircraftDev ?? [] }, m)) ? 1 : 0);
    const ground = groundKillStats(np.groundKills ?? {});
    ctx.groundTotal += ground.total;
    for (const id of Object.keys(np.groundKills ?? {})) groundSeen.add(id);
    ctx.researchTop = Math.max(ctx.researchTop, TOP_RESEARCH.filter((id) => np.research.includes(id)).length);
    ctx.carriersOwned = Math.max(ctx.carriersOwned, np.ships.filter((id) => CARRIERS.has(id)).length);
    ctx.researchDone = Math.max(ctx.researchDone, np.research.length);
    ctx.captains = Math.max(ctx.captains, (np.captains ?? []).length);
    ctx.captainTraits = Math.max(ctx.captainTraits, Object.values(np.captainStats ?? {}).reduce((sum, st) => sum + earnedTraits(st).length, 0));
    for (const xp of Object.values(np.captainXp ?? {})) ctx.captainLevel = Math.max(ctx.captainLevel, levelForXp(xp));
    for (const st of Object.values(np.captainStats ?? {})) ctx.captainSinks = Math.max(ctx.captainSinks, st?.sinks ?? 0);
    for (const levels of Object.values(np.facilities ?? {})) for (const lv of Object.values(levels ?? {})) ctx.facilityLevels += lv ?? 0;
    ctx.rankIndex = Math.max(ctx.rankIndex, rankOf({ ...np, nation }).index);
    // 0.0.52: national focuses (#49), planned ships (#309), designs (#51), equipment improved (#368).
    ctx.focusDone = Math.max(ctx.focusDone, np.focus?.done.length ?? 0);
    // 艦ごとの戦歴 (#416): the most enemies one ship has sunk.
    ctx.bestShipSinks = Math.max(ctx.bestShipSinks, ...Object.values(np.shipRecords ?? {}).map((r) => sunkTotal(r)), 0);
    // 国の道 (#416): navies whose own way of the national focus is done to its end.
    if (np.focus?.done.includes(`${nation.toLowerCase()}_way3`)) ctx.waysDone += 1;
    // 制海権 (#50): the seas one navy holds (won and not taken back).
    ctx.seasHeld = Math.max(ctx.seasHeld, heldAreas(CAMPAIGN.areas, np.campaign, parseSeaControl(np.sea)).length);
    const src = { ...np, nation, sea: parseSeaControl(np.sea) };
    ctx.regionsHeld = Math.max(ctx.regionsHeld, regionsHeldBy(src, Date.now()));
    ctx.airHeld = Math.max(ctx.airHeld, airHeldBy(src, Date.now()));
    ctx.suppliedRegions = Math.max(ctx.suppliedRegions, suppliedBy(src, Date.now()));
    ctx.outposts = Math.max(ctx.outposts, src.sea.outposts?.length ?? 0);
    ctx.plannedOwned = Math.max(ctx.plannedOwned, np.ships.filter((id) => PLANNED.has(id)).length);
    ctx.designsDrawn = Math.max(ctx.designsDrawn, np.designs?.length ?? 0);
    ctx.twinMainDesigns = Math.max(ctx.twinMainDesigns, (np.designs ?? []).filter((d) => mainGunCount(d.modules) > 1).length);
    ctx.designStage = Math.max(ctx.designStage, designTier(np.focus?.done.length ?? 0, np.research ?? []));
    ctx.designsOwned += np.ships.filter((id) => (np.designs ?? []).some((d) => d.id === id)).length;
    ctx.equipStarsMax = Math.max(ctx.equipStarsMax, ...Object.values(np.equipStars ?? {}), 0);
    ctx.foreignOwned += np.ships.filter((id) => id.includes('@')).length;
  }
  // 図鑑 (#384): ships some nation owns or the fleet has met.
  ctx.shipsKnown = new Set([...nations.flatMap(([, np]) => np?.ships ?? []), ...(save.record?.encountered ?? [])].filter((id) => SHIP_CLASS.has(id))).size;
  ctx.groundKinds = groundKillStats(Object.fromEntries([...groundSeen].map((id) => [id, 1]))).kinds;
  return { ...ctx, totals, clearedTheaters: [...theaters], goldEarned: save.wallet?.earned ?? 0 };
}

/** The save with every medal it has now earned (#92), and those new ones. */
export function awardEarnedMedals<T extends Pick<ISave, 'nations' | 'record'> & { wallet?: IWallet }>(save: T): { save: T; medals: IMedal[] } {
  const medals = newMedals(save.record, medalContext(save));
  if (medals.length === 0) return { save, medals };
  // Every medal comes with gold (#183).
  const wallet = save.wallet ? { wallet: addGold(save.wallet, GOLD_PER_MEDAL * medals.length) } : {};
  return { save: { ...save, record: awardMedals(save.record, medals), ...wallet }, medals };
}
