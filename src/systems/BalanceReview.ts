/**
 * The figures of the balance review (#223 #467, pure): what the release check measures beside the hour's economy
 * (EconomyModel) and the duels (BalanceModel). Used by `npm run balance` and the balance tests, not by the game.
 * How to run the review and read it: docs/specs/systems/balance-review.md.
 */
import campaignData from '@/data/campaign.json';
import ijn from '@/data/ships/ijn.json';
import usn from '@/data/ships/usn.json';
import km from '@/data/ships/km.json';
import rn from '@/data/ships/rn.json';
import fr from '@/data/ships/fr.json';
import su from '@/data/ships/su.json';
import rm from '@/data/ships/rm.json';
import weaponData from '@/data/weapons/weapons.json';
import { ALL_SCENARIOS } from '@/data/scenarios';
import { battleXp, xpForLevel } from '@/systems/CaptainSystem';
import { allDiscoveries } from '@/systems/DiscoverySystem';
import { EVENT_KINDS } from '@/systems/EventKinds';
import { QUESTS } from '@/systems/QuestSystem';
import { shipDps } from '@/systems/BalanceModel';
import { nationBases } from '@/systems/BaseSystem';
import { enemyShips, theatersFor } from '@/systems/CampaignSystem';
import { operationRoute, operationsOf, YEAR_DANGER } from '@/systems/ChronicleSystem';
import { areaDepth, enemyScale, fleetPower, recommendedRank } from '@/systems/DifficultyCurve';
import { ECONOMY, hourBudget, IEconomyPhase } from '@/systems/EconomyModel';
import { IExpedition } from '@/systems/ExpeditionSystem';
import { costCap, shipCost } from '@/systems/FleetCost';
import { areaBlock, baseSector, colGap, dangerAt, findRoute, homePort, ISectorRef, isSea, routeFuel, SECTOR_PX, sectorCentre, wrapCol } from '@/systems/OpenSeaSystem';
import { examAreas, MERIT_CAMPAIGN_WIN, MERIT_FIRST_CLEAR, MERIT_PER_SINK, MERIT_SINK_CAP, RANK_MISSIONS, RANKS } from '@/systems/RankSystem';
import { addResources, RESOURCE_KEYS, resources } from '@/systems/ResourceSystem';
import { seaPlaces } from '@/systems/SeaPlaceSystem';
import { basePoints, CONTROL_SAFE, EVENT_CAP, EVENT_POINTS, regionAt, regionOfArea } from '@/systems/SeaRegionSystem';
import { ShipRegistry } from '@/systems/ShipRegistry';
import { buildTechFor, gradeAllowed, isRewardOnly, rewardAreaOf, shipGrade } from '@/systems/ShipyardSystem';
import { seaIncome } from '@/systems/SeaControlSystem';
import { SWEEP_MAX, SWEEP_RECHARGE_MS } from '@/systems/SweepSystem';
import { TECH_TREE } from '@/systems/ResearchSystem';
import { WORLD_HOUR_MS } from '@/systems/WorldClock';
import { MEET_PX, RESIDENT_DAY_HOURS, residentsFor, residentsNear, theaterCells } from '@/systems/WorldSim';
import { worldEnemyFleet, worldEnemyScale, worldReward } from '@/systems/WorldSystem';
import { ICampaignArea, ICampaignData } from '@/types/Campaign';
import { Nation } from '@/types/Nation';
import { IResources } from '@/types/Progression';
import { IShipData } from '@/types/Ship';
import { ShipClass } from '@/types/ShipClass';
import { IWeaponData } from '@/types/Weapon';

const DATA = campaignData as unknown as ICampaignData;
export const ALL_SHIPS = [ijn, usn, km, rn, fr, su, rm].flatMap((f) => f.ships as unknown as IShipData[]);
const REGISTRY = new ShipRegistry(ALL_SHIPS);
const WEAPONS = new Map((weaponData.weapons as IWeaponData[]).map((w) => [w.id, w]));
const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// --- 艦の強さ: grades ------------------------------------------------------------------------------------------------

/** Armour of a typical opponent of the ship's own class. */
const TYPICAL_ARMOR: Record<ShipClass, number> = {
  [ShipClass.Battleship]: 55, [ShipClass.Carrier]: 30, [ShipClass.Cruiser]: 35, [ShipClass.Destroyer]: 15, [ShipClass.Submarine]: 6,
};

/** A ship's fighting strength: hull × firepower against its own class, or for a carrier hull × planes (#319). */
export function shipStrength(s: IShipData): number {
  const hull = s.hp * (1 + s.armor / 100);
  if (s.shipClass === ShipClass.Carrier) return Math.sqrt(hull) * (s.airWing ? s.airWing.fighters + s.airWing.diveBombers + s.airWing.torpedoBombers : 0);
  const guns = s.weapons.map((id) => WEAPONS.get(id)).filter((w): w is IWeaponData => w !== undefined);
  return hull * shipDps(guns, { shipClass: s.shipClass, armor: TYPICAL_ARMOR[s.shipClass] });
}

export interface IGradeStrength { shipClass: ShipClass; grade: number; ships: number; strength: number }

/** The median strength of each class's historical ships at each grade (格), in grade order. */
export function gradeStrengths(): IGradeStrength[] {
  const pool = ALL_SHIPS.filter((s) => !s.fictional && !s.sisterOf);
  return Object.values(ShipClass).flatMap((shipClass) => {
    const own = pool.filter((s) => s.shipClass === shipClass);
    return [...new Set(own.map(shipGrade))].sort((a, b) => a - b).map((grade) => {
      const list = own.filter((s) => shipGrade(s) === grade);
      return { shipClass, grade, ships: list.length, strength: Math.round(median(list.map(shipStrength))) };
    });
  });
}

// --- 作戦の難しさ: the recommended fleet against the enemy ------------------------------------------------------------

/** The rank whose seas give a reward-only ship (Infinity: no area does). */
function rewardRank(s: IShipData): number {
  const area = DATA.areas.find((a) => a.id === rewardAreaOf(s));
  return area ? recommendedRank(areaDepth(DATA, area, s.nation)).index : Infinity;
}

/**
 * The fleet of a player at a rank: the strongest hulls its research, grade, slots and cost cap allow, led by a gun
 * ship, carriers in at most a third of the slots. Reward-only ships count once the seas that give them lie below the
 * rank (the big ships of Germany and the Soviet Union are mostly rewards); planned ships only as such rewards.
 * `npm run sim` picks nearly the same fleet, but leaves the reward ships out and adds the navy's superweapon.
 */
export function rankFleet(nation: string, rankIndex: number): IShipData[] {
  const tech = new Set(TECH_TREE.filter((n) => (n.rank ?? 0) <= rankIndex).map((n) => n.id));
  const byPower = (x: IShipData, y: IShipData): number => fleetPower([y]) - fleetPower([x]);
  const pool = ALL_SHIPS
    .filter((s) => s.nation === nation && (isRewardOnly(s) ? rewardRank(s) < rankIndex : !s.fictional) && s.shipClass !== ShipClass.Submarine && gradeAllowed(shipGrade(s), rankIndex))
    .filter((s) => { const t = buildTechFor(s); return !t || tech.has(t) || isRewardOnly(s); })
    .sort(byPower);
  const slots = RANKS[rankIndex].slots;
  const guns = pool.filter((s) => s.shipClass !== ShipClass.Carrier);
  const carriers = pool.filter((s) => s.shipClass === ShipClass.Carrier).slice(0, Math.floor(slots / 3));
  const fleet: IShipData[] = [];
  let used = 0;
  for (const s of [...guns.slice(0, 1), ...[...guns.slice(1), ...carriers].sort(byPower)]) {
    if (fleet.length >= slots) break;
    if (used + shipCost(s) > costCap(rankIndex)) continue;
    fleet.push(s);
    used += shipCost(s);
  }
  return fleet;
}

export interface IAreaRatio { nation: string; area: string; theater: string; rank: number; enemy: number; own: number; ratio: number }

const areasFor = (nation: string): ICampaignArea[] => {
  const theaters = new Set(theatersFor(DATA, nation as Nation).map((t) => t.id));
  return DATA.areas.filter((a) => theaters.has(a.theater) && !a.training);
};

/** Every area a navy fights in: the enemy's strength there over the recommended rank's plain fleet. */
export function areaRatios(nation: string): IAreaRatio[] {
  return areasFor(nation).map((a) => {
    const rank = recommendedRank(areaDepth(DATA, a, nation)).index;
    const foe = DATA.theaters.find((t) => t.id === a.theater)?.opponents[nation as Nation];
    const enemy = fleetPower(enemyShips(a, REGISTRY, foe)) * enemyScale(DATA, a, nation);
    const own = fleetPower(rankFleet(nation, rank));
    return { nation, area: a.id, theater: a.theater, rank, enemy, own, ratio: enemy / own };
  });
}

// --- 育成と昇進 --------------------------------------------------------------------------------------------------------

/** The stage of play of a rank: 序盤 to 中尉, 中盤 to 中佐, then 終盤 (economy.json). */
export function phaseOfRank(rankIndex: number): IEconomyPhase {
  return ECONOMY.phases[rankIndex <= 3 ? 0 : rankIndex <= 7 ? 1 : 2];
}

export interface IRankHours { rank: number; name: string; heaviest: string; battles: number; hours: number }

/**
 * Hours of play from the rank below to each rank: its heaviest demand (the missions are worked on together, and count
 * from the last promotion, #401). Medals aside: they come over the whole career.
 */
export function rankHours(nation = 'IJN'): IRankHours[] {
  return RANKS.slice(2).map((r) => {
    const held = r.index - 1;
    const phase = phaseOfRank(held);
    // The fleets in the seas meant for the rank held (the last ones below it when there are none).
    const seas = areasFor(nation).map((a) => ({ a, rank: recommendedRank(areaDepth(DATA, a, nation)).index })).filter((x) => x.rank <= held);
    const near = seas.filter((x) => x.rank === Math.max(...seas.map((y) => y.rank)));
    const sinks = near.reduce((n, x) => n + x.a.enemy.ships.length, 0) / near.length;
    const perHour = phase.battlesPerHour;
    const sShare = ECONOMY.rankShare.S ?? 0;
    const wins = (n: number): number => n / ECONOMY.winRate;
    const demands: Array<[string, number]> = (RANK_MISSIONS[r.index] ?? []).filter((m) => m.stat !== 'medal').map((m) => {
      if (m.stat === 'sweep') return [m.text, Math.max(0, m.goal - SWEEP_MAX) * (SWEEP_RECHARGE_MS / 3_600_000) * perHour];
      if (m.stat === 'sink') return [m.text, wins(m.goal / sinks)];
      if (m.stat === 'bigS') return [m.text, m.goal / (ECONOMY.winRate * sShare)];
      // One of the kind asked for in each battle picked for it.
      return [m.text, wins(m.goal)];
    });
    // Merit: the seas meant for the rank held are won for the first time on the way (and as many as the exam asks).
    const need = r.minMerit - RANKS[held].minMerit;
    const sinkMerit = Math.min(MERIT_SINK_CAP, sinks) * MERIT_PER_SINK;
    const asked = (RANK_MISSIONS[r.index] ?? []).find((m) => m.stat === 'areaClear')?.goal ?? 0;
    const firsts = Math.min(Math.max(near.length, asked), Math.ceil(need / (MERIT_FIRST_CLEAR + sinkMerit)));
    const rest = Math.max(0, need - firsts * (MERIT_FIRST_CLEAR + sinkMerit)) / (MERIT_CAMPAIGN_WIN + sinkMerit);
    demands.push([`戦功 ${need}`, wins(firsts + rest)]);
    if (r.exam === 'allAreas') {
      // The areas not yet won when 大将 is reached: those meant for the last two ranks.
      demands.push(['全海域の攻略 (大将・元帥向けの残り)', wins(examAreas(nation).filter((id) => recommendedRank(areaDepth(DATA, DATA.areas.find((a) => a.id === id)!, nation)).index >= held).length)]);
    }
    const [heaviest, battles] = demands.sort((x, y) => y[1] - x[1])[0];
    return { rank: r.index, name: r.name, heaviest, battles, hours: battles / perHour };
  });
}

/** Battles (won, four ships sunk) a captain needs for a level. */
export function battlesForLevel(level: number): number {
  return xpForLevel(level) / battleXp({ victory: true, enemiesSunk: 4, flagship: false, survived: true });
}

export interface IEventBoard { kind: string; worth: number; gold: number }

/** What the ten quests of each kind of event pay together. */
export function eventBoards(): IEventBoard[] {
  return EVENT_KINDS.map((kind) => {
    const list = QUESTS.filter((q) => q.kind === 'event' && q.during === kind);
    return { kind, worth: list.reduce((n, q) => n + worthOf(q.reward ?? {}), 0), gold: list.reduce((n, q) => n + (q.gold ?? 0), 0) };
  });
}

// --- 遠征 --------------------------------------------------------------------------------------------------------------

/** What a resource is worth next to fuel (bauxite is the scarce one: it comes at about half the others' pace). */
const WORTH: IResources = { fuel: 1, ammo: 1, steel: 1, bauxite: 2 };
export const worthOf = (r: Partial<IResources>): number => RESOURCE_KEYS.reduce((n, k) => n + (r[k] ?? 0) * WORTH[k], 0);

/** What an expedition pays an hour for each ship sent. */
export function expeditionPerShipHour(e: IExpedition): number {
  return (worthOf(e.reward) * 60) / e.minutes / e.ships;
}

// --- 広い海 ------------------------------------------------------------------------------------------------------------

export interface IDangerRow { danger: number; enemy: number; ships: number; rank: number; reward: IResources }

/** The enemy patrols at each danger: their strength, and the lowest rank whose plain fleet matches it (median navy). */
export function dangerRows(nation = 'IJN'): IDangerRow[] {
  const foes = [...new Set(theatersFor(DATA, nation as Nation).map((t) => t.opponents[nation as Nation]))].filter((n): n is Nation => n !== undefined);
  return Array.from({ length: 10 }, (_, i) => i + 1).map((danger) => {
    const fleets = foes.flatMap((f) => Array.from({ length: 8 }, (_, k) => worldEnemyFleet(ALL_SHIPS.filter((s) => s.nation === f), { id: `review:${k}`, danger })));
    const enemy = median(fleets.map((f) => fleetPower(f) * worldEnemyScale(danger)));
    const rank = RANKS.slice(1).find((r) => fleetPower(rankFleet(nation, r.index)) >= enemy)?.index ?? RANKS.length;
    return { danger, enemy: Math.round(enemy), ships: fleets[0].length, rank, reward: worldReward(danger) };
  });
}

/** What a win at sea adds (外洋の報酬), as a share of what one of the stage's battles brings. */
export function seaWinShare(phase: IEconomyPhase, danger: number): number {
  const battle = addResources(resources(), hourBudget(phase).income.battle, 1 / phase.battlesPerHour);
  return worthOf(worldReward(danger)) / worthOf(battle);
}

/** Areas held at each stage (docs/balance/0.0.62.md), the most of its range. */
export const AREAS_HELD: Record<string, number> = { early: 5, mid: 25, late: 60 };

/** The income of the seas held (制海権), as a share of the stage's whole hour. */
export function seaIncomeShare(phase: IEconomyPhase): number {
  return worthOf(seaIncome(AREAS_HELD[phase.id])) / worthOf(hourBudget(phase).totalIn);
}

/** Discoveries within a tank's round trip of the home port (24 sectors), and all of them. */
export function discoveryCounts(nation: string): { near: number; all: number } {
  const home = homePort(nation)!;
  const list = allDiscoveries(nation);
  return { near: list.filter((d) => Math.hypot(colGap(d.c, home.c), d.r - home.r) <= 24).length, all: list.length };
}

export interface IFortControl { nation: string; name: string; danger: number; base: number; wins: number | null; short: number }

/** Each navy's stronghold: its sea's control with nothing done, and the wins there that bring it to 50% (null: wins alone don't). */
export function fortControls(nations: readonly string[]): IFortControl[] {
  return nations.map((nation) => {
    const fort = seaPlaces(nation).find((p) => p.kind === 'fort')!;
    const region = regionAt(fort)!;
    const base = Math.max(0, basePoints(region, { nation, cleared: [], lost: [] }));
    const need = Math.max(0, CONTROL_SAFE - base);
    return { nation, name: fort.name, danger: dangerAt(nation, fort), base, wins: need > EVENT_CAP ? null : Math.ceil(need / EVENT_POINTS.win), short: Math.max(0, need - EVENT_CAP) };
  });
}

export interface IAreaFuel { nation: string; area: string; base: string; fuel: number }

const fuelBetween = (a: ISectorRef, b: ISectorRef): number => { const way = findRoute(a, b); return way ? routeFuel(way) : Infinity; };

/** The fuel from the nearest of a navy's harbours (its bases, whatever the rank that opens them) to a place. */
export function nearestHarbourFuel(nation: string, to: ISectorRef): { base: string; fuel: number } {
  const all = [{ base: 'home', at: homePort(nation) as ISectorRef }, ...nationBases(nation as Nation).map((b) => ({ base: b.id, at: baseSector(b.id) })).filter((b): b is { base: string; at: ISectorRef } => b.at !== undefined)];
  // The route search is the dear part: only the three nearest as the crow flies.
  const near = all.map((b) => ({ ...b, gap: Math.hypot(colGap(b.at.c, to.c), b.at.r - to.r) })).sort((x, y) => x.gap - y.gap).slice(0, 3);
  return near.map((b) => ({ base: b.base, fuel: fuelBetween(b.at, to) })).sort((x, y) => x.fuel - y.fuel)[0];
}

/** Every campaign area of a navy: the fuel there from its nearest harbour. */
export function areaFuels(nation: string): IAreaFuel[] {
  return areasFor(nation).filter((a) => areaBlock(a.id)).map((a) => {
    const block = areaBlock(a.id)!;
    return { nation, area: a.id, ...nearestHarbourFuel(nation, regionOfArea(a.id)?.seed ?? block) };
  });
}

/** Sectors a fleet sails in a world hour on autopilot (0.0.72's measure). */
const SAIL_PER_HOUR = 14;

/**
 * Enemies met in a world hour (five real minutes) of sailing straight across a navy's seas, on average: voyages from
 * many sea sectors, each counted against the day's residents within MEET_PX of the way.
 */
export function encountersPerHour(nation: string, voyages = 150): number {
  const theaters = theatersFor(DATA, nation as Nation).map((t) => t.id);
  const cells = theaterCells();
  const sea = theaters.flatMap((t) => cells[t] ?? []);
  const day = 20_000;
  const start = day * RESIDENT_DAY_HOURS * WORLD_HOUR_MS;
  const list = residentsFor(nation, theaters, day).filter((r) => r.kind === 'patrol' || r.kind === 'convoy');
  let met = 0;
  let sailed = 0;
  for (let i = 0; i < voyages; i++) {
    const from = sea[Math.floor((i * 0.618034 % 1) * sea.length)];
    const dir = i % 2 === 0 ? 1 : -1;
    const seen = new Set<string>();
    for (let step = 0; step < SAIL_PER_HOUR * 2; step++) {
      const s = { c: wrapCol(from.c + Math.floor(step / 2) * dir), r: from.r };
      if (!isSea(s.c, s.r)) break;
      sailed += 0.5;
      const at = sectorCentre(s);
      const now = start + ((i % RESIDENT_DAY_HOURS) + step / (SAIL_PER_HOUR * 2)) * WORLD_HOUR_MS;
      for (const n of residentsNear(list, { x: at.x + (step % 2) * 0.5 * SECTOR_PX * dir, y: at.y }, now, MEET_PX)) seen.add(n.r.id);
    }
    met += seen.size;
  }
  return (met / sailed) * SAIL_PER_HOUR;
}

export interface IOperationReach { nation: string; id: string; name: string; danger: number; home: number; base: string; fuel: number; strength: number }

/** Each operation of the chronicle: the fuel to where it sails past, from the home port and from the nearest harbour, and its fleet over a patrol of the same danger. */
export function operationReach(nation: string): IOperationReach[] {
  const patrol = dangerRows(nation);
  return operationsOf(nation as Nation).map((op) => {
    const route = operationRoute(op);
    const mid = route[Math.floor(route.length / 2)];
    const danger = YEAR_DANGER[op.date.slice(0, 4)];
    const foe = op.foes[nation as Nation] as Nation;
    const forces = ALL_SCENARIOS.find((x) => x.id === op.scenario)?.forces;
    const force = forces && [forces.A, forces.B].find((f) => f.nation === foe);
    const ships = (force?.ships ?? op.ships?.[foe] ?? []).map((id) => REGISTRY.byId(id)).filter((s): s is IShipData => s !== undefined);
    const near = nearestHarbourFuel(nation, mid);
    return {
      nation, id: op.id, name: op.name, danger, home: fuelBetween(homePort(nation)!, mid), ...near,
      strength: ships.length > 0 ? (fleetPower(ships) * worldEnemyScale(danger)) / patrol[danger - 1].enemy : 1,
    };
  });
}

