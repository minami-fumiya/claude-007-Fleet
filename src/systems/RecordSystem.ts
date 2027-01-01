import { SCREEN_HELP } from './ScreenHelp';
import { EVENT_KINDS } from './EventKinds';
import { IBattleRecordInput, ICareerStats, IMedal, IModeRecord, IScenarioBest, IScenarioRecord, IServiceRecord, RecordMode } from '@/types/Record';
import { ALL_SCENARIOS } from '@/data/scenarios';
import { ShipClass } from '@/types/ShipClass';
import campaignData from '@/data/campaign.json';
import aircraftData from '@/data/aircraft.json';
import { earnedTitles } from './AdmiralTitles';
import { GROUND_WEAPONS } from './GroundSystem';
import { TUNES } from './MusicScore';

/** Service record and medals (pure): career totals from every battle, and the medals they earn. */


/** Aircraft models a navy can develop, all navies together (#408): the 航空の殿堂's last step. */
const AIRCRAFT_TOTAL = (aircraftData as { aircraft: Array<{ type: string; base?: string }> }).aircraft.filter((a) => a.type !== 'Recon' || a.base === 'flyingBoat').length;
export function emptyRecord(): IServiceRecord {
  return { ...emptyModeRecord(), medals: [], byMode: {}, scenarios: {}, career: emptyCareer(), tunesHeard: [], encountered: [], kills: {} };
}

export function emptyModeRecord(): IModeRecord {
  return { sorties: 0, victories: 0, perfectVictories: 0, sunk: {}, damageDealt: 0, bestDamage: 0, shipsLost: 0 };
}

export function totalSunk(r: Pick<IModeRecord, 'sunk'>): number {
  return Object.values(r.sunk).reduce((a, n) => a + (n ?? 0), 0);
}

/**
 * Battle pixels per nautical mile (#92): a ship's speed is about 4.4 px/s per knot and a battle second stands for a
 * minute at sea, so 4.4 × 60.
 */
export const PX_PER_NM = 264;

/** 通算の記録 (#92): nothing yet. */
export function emptyCareer(): ICareerStats {
  return { distanceNm: 0, shellsFired: 0, shellHits: 0, torpedoesFired: 0, torpedoHits: 0, chargesDropped: 0, planesDown: 0, damageTaken: 0, battleSec: 0, longestSec: 0, fastestWinSec: 0, mostSunk: 0 };
}

/** One battle added to the career figures (#92): sums, the longest battle, the quickest win and the most sunk. */
export function addCareer(c: ICareerStats, b: IBattleRecordInput): ICareerStats {
  const x = b.career ?? {};
  const n = (v: number | undefined): number => Math.max(0, Math.round(v ?? 0));
  const sec = n(x.battleSec);
  return {
    distanceNm: c.distanceNm + n(x.distanceNm),
    shellsFired: c.shellsFired + n(x.shellsFired),
    shellHits: c.shellHits + n(x.shellHits),
    torpedoesFired: c.torpedoesFired + n(x.torpedoesFired),
    torpedoHits: c.torpedoHits + n(x.torpedoHits),
    chargesDropped: c.chargesDropped + n(x.chargesDropped),
    planesDown: c.planesDown + n(x.planesDown),
    damageTaken: c.damageTaken + n(x.damageTaken),
    battleSec: c.battleSec + sec,
    longestSec: Math.max(c.longestSec, sec),
    fastestWinSec: b.victory && sec > 0 && (c.fastestWinSec === 0 || sec < c.fastestWinSec) ? sec : c.fastestWinSec,
    mostSunk: Math.max(c.mostSunk, b.sunkClasses.length),
  };
}

/** Hits over shots in percent (#92), or undefined before the first shot. */
export function hitRate(hits: number, fired: number): number | undefined {
  return fired > 0 ? Math.round((Math.min(hits, fired) / fired) * 1000) / 10 : undefined;
}

export const RECORD_MODES: RecordMode[] = ['campaign', 'exercise', 'scenario'];
export const RECORD_MODE_LABEL: Record<RecordMode, string> = { campaign: '作戦', exercise: '演習', scenario: '史実' };

/** One battle added to a set of figures. */
function addBattle<T extends IModeRecord>(r: T, b: IBattleRecordInput): T {
  const sunk = { ...r.sunk };
  for (const c of b.sunkClasses) sunk[c] = (sunk[c] ?? 0) + 1;
  const damage = Math.max(0, Math.round(b.damageDealt));
  return {
    ...r,
    sorties: r.sorties + 1,
    victories: r.victories + (b.victory ? 1 : 0),
    perfectVictories: r.perfectVictories + (b.victory && b.shipsLost === 0 ? 1 : 0),
    sunk,
    damageDealt: r.damageDealt + damage,
    bestDamage: Math.max(r.bestDamage, damage),
    shipsLost: r.shipsLost + Math.max(0, b.shipsLost),
  };
}

/**
 * 図鑑 (#384): the enemies met in a battle go into the book, and the ships sunk are counted by id. `met` lists each
 * enemy once per hull (an id may come more than once); convoys are left out by the caller.
 */
export function noteEnemies(r: IServiceRecord, met: ReadonlyArray<{ id: string; sunk: boolean }>): IServiceRecord {
  const known = met.map((m) => m.id).filter((id) => id !== '');
  if (known.length === 0) return r;
  const kills = { ...(r.kills ?? {}) };
  for (const m of met) if (m.sunk && m.id) kills[m.id] = (kills[m.id] ?? 0) + 1;
  return { ...r, encountered: [...new Set([...(r.encountered ?? []), ...known])], kills };
}

/** 音楽室 (#383): a tune heard for the first time goes on the list; the same record otherwise. */
export function noteTune(r: IServiceRecord, id: string): IServiceRecord {
  return (r.tunesHeard ?? []).includes(id) ? r : { ...r, tunesHeard: [...(r.tunesHeard ?? []), id] };
}

/**
 * Adds a battle to the record (#177): to its kind's figures always, to the career totals unless it is a historical
 * scenario, and a scenario's win or loss to that scenario's side.
 */
export function recordBattle(r: IServiceRecord, b: IBattleRecordInput, mode: RecordMode = 'campaign', scenario?: { id: string; force: 'A' | 'B' }): IServiceRecord {
  const byMode = { ...(r.byMode ?? {}), [mode]: addBattle(r.byMode?.[mode] ?? emptyModeRecord(), b) };
  const out: IServiceRecord = { ...(mode === 'scenario' ? r : { ...addBattle(r, b), career: addCareer(r.career ?? emptyCareer(), b) }), byMode };
  if (mode !== 'scenario' || !scenario) return out;
  const was: IScenarioRecord = r.scenarios?.[scenario.id] ?? { wins: {}, losses: {} };
  const key = b.victory ? 'wins' : 'losses';
  const battle: IScenarioBest = { victory: b.victory, sunk: b.sunkClasses.length, lost: Math.max(0, b.shipsLost) };
  const prev = was.best?.[scenario.force];
  const best = prev && !betterBest(battle, prev) ? prev : battle;
  const now: IScenarioRecord = { ...was, [key]: { ...was[key], [scenario.force]: (was[key][scenario.force] ?? 0) + 1 }, best: { ...(was.best ?? {}), [scenario.force]: best } };
  return { ...out, scenarios: { ...(r.scenarios ?? {}), [scenario.id]: now } };
}

/**
 * Battles fought before the record was split (#177): the career totals less what the campaign and the exercises
 * have counted since. Shown as 区分なし (0.0.30 以前); never negative.
 */
export function unsortedRecord(r: IServiceRecord): IModeRecord {
  const parts = (['campaign', 'exercise'] as const).map((m) => r.byMode?.[m] ?? emptyModeRecord());
  const less = (k: 'sorties' | 'victories' | 'perfectVictories' | 'damageDealt' | 'shipsLost'): number => Math.max(0, r[k] - parts.reduce((s, p) => s + p[k], 0));
  const sunk: IModeRecord['sunk'] = {};
  for (const c of Object.values(ShipClass)) {
    const n = (r.sunk[c] ?? 0) - parts.reduce((s, p) => s + (p.sunk[c] ?? 0), 0);
    if (n > 0) sunk[c] = n;
  }
  const best = Math.max(0, ...parts.map((p) => p.bestDamage));
  return { sorties: less('sorties'), victories: less('victories'), perfectVictories: less('perfectVictories'), sunk, damageDealt: less('damageDealt'), bestDamage: r.bestDamage > best ? r.bestDamage : 0, shipsLost: less('shipsLost') };
}

/** True when `a` beats `b` (#200): a win first, then more sunk, then fewer lost. */
export function betterBest(a: IScenarioBest, b: IScenarioBest): boolean {
  if (a.victory !== b.victory) return a.victory;
  if (a.sunk !== b.sunk) return a.sunk > b.sunk;
  return a.lost < b.lost;
}

/** Scenarios won from the side that lost the real battle (#200 史実を覆す). */
export function overturnedCount(r: Pick<IServiceRecord, 'scenarios'>): number {
  return ALL_SCENARIOS.filter((sc) => {
    const w = sc.history?.winner;
    const loser = w === 'A' ? 'B' : w === 'B' ? 'A' : null;
    return loser !== null && (r.scenarios?.[sc.id]?.wins[loser] ?? 0) > 0;
  }).length;
}

/** Scenarios played from both sides (#200 歴史家). */
export function bothSidesPlayed(r: Pick<IServiceRecord, 'scenarios'>): number {
  const played = (s: IScenarioRecord, f: 'A' | 'B'): boolean => (s.wins[f] ?? 0) + (s.losses[f] ?? 0) > 0;
  return ALL_SCENARIOS.filter((sc) => {
    const s = r.scenarios?.[sc.id];
    return s !== undefined && played(s, 'A') && played(s, 'B');
  }).length;
}

/** Scenarios of a sea area won from either side, against how many it has (#200). */
function theaterWins(r: Pick<IServiceRecord, 'scenarios'>, theater: string): number {
  const list = ALL_SCENARIOS.filter((sc) => sc.theater === theater);
  const won = list.filter((sc) => ((r.scenarios?.[sc.id]?.wins.A ?? 0) + (r.scenarios?.[sc.id]?.wins.B ?? 0)) > 0).length;
  return won >= list.length ? 1 : 0;
}

/** Scenarios won at least once from either side, and from both sides (#177). */
export function scenarioWins(r: Pick<IServiceRecord, 'scenarios'>): { won: number; bothSides: number } {
  const all = Object.values(r.scenarios ?? {});
  return {
    won: all.filter((s) => (s.wins.A ?? 0) + (s.wins.B ?? 0) > 0).length,
    bothSides: all.filter((s) => (s.wins.A ?? 0) > 0 && (s.wins.B ?? 0) > 0).length,
  };
}

/** Context medals may need beyond the record itself (#92): totals over every nation the admiral has played. */
/** 七つの海 (#250): the theaters that are seas, the Baltic and the Black Sea (inland seas) aside. */
export const SEVEN_SEAS: string[] = (campaignData.theaters as Array<{ id: string; inland?: boolean }>).filter((t) => !t.inland).map((t) => t.id);

export interface IMedalContext {
  /** Campaign theaters with every area cleared */
  clearedTheaters: string[];
  /** Lifetime quest-event totals (#158), summed over the nations */
  totals?: Partial<Record<string, number>>;
  /** Campaign areas cleared, and those won with an S rank */
  areasCleared?: number;
  areasS?: number;
  shipsOwned?: number;
  researchDone?: number;
  captains?: number;
  /** Highest captain level */
  captainLevel?: number;
  /** Most facilities one base is raising at once (#216) */
  parallelFacilities?: number;
  /** Most docks one base has (#211) */
  maxDocks?: number;
  /** 1 when some nation holds all four resources at its holding cap (#221) */
  fullStock?: number;
  /** Highest steel holding cap of any nation (#221) */
  steelCap?: number;
  /** Most bases one nation has open (built, #217) */
  basesOpen?: number;
  /** Furthest place in its navy's order (#293: 1 for the first sea) of a theater some nation has won all of */
  farthestSea?: number;
  /** Classes (lead + sisters, #85) one nation owns every ship of, best nation */
  classesComplete?: number;
  /** Different expeditions one nation has sent (#359), best nation */
  expeditionKinds?: number;
  /** Kinds of equipment one nation holds, fitted or in the stock (#55), best nation */
  equipmentKinds?: number;
  /** 1 when some nation owns its own superweapon (#148) */
  ownSuperweapon?: number;
  /** 1 when some nation has developed every carrier model of its navy (#87) */
  aircraftComplete?: number;
  /** 航空の殿堂 (#408): aircraft models developed, every navy's together */
  aircraftDeveloped?: number;
  /** 遠洋章 (#65): the most dangerous ring of the open sea won in, best navy */
  worldBest?: number;
  /** 本当のオープンワールド (#445): sectors sailed on the world's ocean (all navies) and the most explored (best navy) */
  openSeaSectors?: number;
  openSeaExplored?: number;
  /** 0.0.76: theaters entered by sea and finds made, best navy */
  theatersEntered?: number;
  discoveries?: number;
  /** Ground weapons destroyed in all, and how many different ones (#251) */
  groundTotal?: number;
  groundKinds?: number;
  /** Kinds of ship by 通し番号 type (#249: 戦艦・巡洋戦艦・重巡 …) one nation owns, best nation */
  shipTypes?: number;
  /** Traits earned by one nation's captains, added up, best nation (#252) */
  captainTraits?: number;
  /** 艦隊技術 (#56): the levels of every class added up, best nation */
  techLevels?: number;
  /** Kinds of ship by 中分類 (#260: 高速戦艦・防空駆逐艦 …) one nation owns, best nation */
  midClasses?: number;
  /** Escorts (海防艦・護衛駆逐艦, #260) one nation owns, best nation */
  escortsOwned?: number;
  /** Research branches finished to their last level (#298), best nation */
  researchTop?: number;
  /** Lowest level among the four resource facilities (all bases summed), best nation (#190) */
  supplyLevel?: number;
  /** Most carriers one nation owns (#204) */
  carriersOwned?: number;
  /** Most enemies one captain's own ship has sunk (#199) */
  captainSinks?: number;
  /** Sum of every facility level built (#146) */
  facilityLevels?: number;
  /** Nations with any progress */
  nationsPlayed?: number;
  /** Highest rank index reached (0 = 准尉) */
  rankIndex?: number;
  /** Lifetime gold earned (#183) */
  goldEarned?: number;
  /** 国家方針 (#49): focuses one nation has done, best nation */
  focusDone?: number;
  /** 制海権 (#50): the most seas one navy holds */
  seasHeld?: number;
  /** 海の地方 (0.0.74): the most regions one navy holds at 50% or more */
  regionsHeld?: number;
  /** 0.0.75: the most regions one navy holds the sky of (60%+), its supply reaches, its forward bases */
  airHeld?: number;
  suppliedRegions?: number;
  outposts?: number;
  /** 国の道 (#416): navies whose own way is done */
  waysDone?: number;
  /** 艦ごとの戦歴 (#416): the most enemies one ship has sunk */
  bestShipSinks?: number;
  /** 架空艦 (#309): planned ships one nation owns, best nation */
  plannedOwned?: number;
  /** 設計艦 (#51): designs one nation has drawn, and ships of them owned in all */
  designsDrawn?: number;
  designsOwned?: number;
  /** 0.0.71 (#416): designs one nation has drawn with two main guns, and the highest design stage reached */
  twinMainDesigns?: number;
  designStage?: number;
  /** 装備改修 (#368): the highest ★ any equipment has reached */
  equipStarsMax?: number;
  /** 他国艦 (#368): other navies' ships owned in all */
  foreignOwned?: number;
  /** 図鑑 (#384): ships in the book, owned by some nation or met in battle */
  shipsKnown?: number;
}

export type MedalCategory = 'sink' | 'battle' | 'campaign' | 'growth' | 'base' | 'special' | 'quest';

export const MEDAL_CATEGORY_LABEL: Record<MedalCategory, string> = {
  sink: '撃沈', battle: '戦闘', campaign: '作戦', growth: '育成', base: '軍港・工廠', special: '特殊', quest: '任務',
};

interface IMedalRule extends IMedal {
  category: MedalCategory;
  /** Where the admiral stands, against `goal` */
  value: (r: IServiceRecord, ctx: IMedalContext) => number;
  goal: number;
}

const sunkOf = (r: IServiceRecord, c: ShipClass): number => r.sunk[c] ?? 0;
const total = (ctx: IMedalContext, event: string): number => ctx.totals?.[event] ?? 0;
const career = (r: IServiceRecord): ICareerStats => r.career ?? emptyCareer();
/** Shots before the hit rate counts for the 名射手章 (#92) */
export const MARKSMAN_SHOTS = 1000;

/** One medal per tier of a ladder: `ranks` names the tiers (三等 / 二等 / 一等 …). */
function ladder(
  id: string, name: string, category: MedalCategory, goals: number[], text: (goal: number) => string,
  value: IMedalRule['value'], ranks = ['三等', '二等', '一等', '特等', '名誉'],
): IMedalRule[] {
  return goals.map((goal, i) => ({ id: i === 0 ? id : `${id}_${i + 1}`, name: goals.length > 1 ? `${name} ${ranks[i]}` : name, description: text(goal), category, value, goal }));
}

/** Medals (#92): the original twelve keep their ids; the ladders add tiers above them. */
export const MEDALS: IMedalRule[] = [
  // 撃沈
  ...ladder('battleship_slayer', '戦艦撃沈章', 'sink', [5, 25, 100], (g) => `戦艦を ${g} 隻撃沈する`, (r) => sunkOf(r, ShipClass.Battleship)),
  ...ladder('carrier_slayer', '空母撃沈章', 'sink', [3, 15, 50], (g) => `空母を ${g} 隻撃沈する`, (r) => sunkOf(r, ShipClass.Carrier)),
  ...ladder('cruiser_slayer', '巡洋艦撃沈章', 'sink', [10, 50, 200], (g) => `巡洋艦を ${g} 隻撃沈する`, (r) => sunkOf(r, ShipClass.Cruiser)),
  ...ladder('destroyer_slayer', '駆逐艦撃沈章', 'sink', [20, 100, 400], (g) => `駆逐艦を ${g} 隻撃沈する`, (r) => sunkOf(r, ShipClass.Destroyer)),
  ...ladder('sub_hunter', '対潜章', 'sink', [5, 25, 100], (g) => `潜水艦を ${g} 隻撃沈する`, (r) => sunkOf(r, ShipClass.Submarine)),
  ...ladder('ace', '武功章', 'sink', [30, 150, 500, 2000], (g) => `累計 ${g} 隻撃沈する`, (r) => totalSunk(r)),
  // 戦闘
  { id: 'first_victory', name: '初陣勝利章', description: '初めて勝利する', category: 'battle', value: (r) => r.victories, goal: 1 },
  ...ladder('victor', '勝利章', 'battle', [10, 50, 200, 1000], (g) => `${g} 回勝利する`, (r) => r.victories),
  ...ladder('veteran', '歴戦章', 'battle', [20, 100, 500, 1000], (g) => `${g} 回出撃する`, (r) => r.sorties),
  ...ladder('perfect', '完全勝利章', 'battle', [5, 25, 100], (g) => `1 隻も失わずに ${g} 回勝利する`, (r) => r.perfectVictories),
  ...ladder('big_gun', '大火力章', 'battle', [3000, 8000, 15000], (g) => `1 回の戦闘で ${g.toLocaleString()} ダメージを与える`, (r) => r.bestDamage),
  ...ladder('firepower', '砲撃章', 'battle', [50_000, 250_000, 1_000_000], (g) => `累計 ${g.toLocaleString()} ダメージを与える`, (r) => r.damageDealt),
  // 陣形 (#345): wins in different formations.
  ...ladder('formations', '陣形章', 'battle', [3, 6], (g) => (g >= 6 ? 'すべての陣形 (6 つ) で勝利する' : `${g} つの陣形で勝利する`),
    (_r, c) => ['winLineAhead', 'winDoubleLine', 'winCircle', 'winEchelon', 'winLineAbreast', 'winVanguard'].filter((e) => total(c, e) > 0).length),
  ...ladder('night_fighter', '夜戦章', 'battle', [5, 30, 100], (g) => `夜戦で ${g} 回勝利する`, (_r, c) => total(c, 'nightWin')),
  ...ladder('s_rank', '完勝章', 'battle', [10, 50, 200], (g) => `S 評価で ${g} 回勝利する`, (_r, c) => total(c, 'winS')),
  // 作戦
  { id: 'pacific', name: '南太平洋制覇章', description: '南太平洋の全海域を攻略する', category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes('pacific') ? 1 : 0), goal: 1 },
  { id: 'atlantic', name: '北大西洋制覇章', description: '北大西洋の全海域を攻略する', category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes('atlantic') ? 1 : 0), goal: 1 },
  { id: 'baltic', name: 'バルト海制覇章', description: 'バルト海戦域の全海域を攻略する', category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes('baltic') ? 1 : 0), goal: 1 },
  { id: 'mediterranean', name: '地中海制覇章', description: '地中海の全海域を攻略する', category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes('mediterranean') ? 1 : 0), goal: 1 },
  ...ladder('explorer', '攻略章', 'campaign', [5, 15, 30], (g) => `作戦の海域を ${g} か所攻略する`, (_r, c) => c.areasCleared ?? 0),
  ...ladder('flawless', '海域完勝章', 'campaign', [3, 10, 25], (g) => `${g} か所の海域で S 評価を取る`, (_r, c) => c.areasS ?? 0),
  ...ladder('operations', '作戦従事章', 'campaign', [20, 100, 400], (g) => `作戦の海域で ${g} 回勝利する`, (_r, c) => total(c, 'campaignWin')),
  ...ladder('convoy', '船団護衛章', 'campaign', [3, 15, 50], (g) => `輸送船団の護衛で ${g} 回勝利する`, (_r, c) => total(c, 'convoyWin')),
  ...ladder('mission', '任務達成章', 'campaign', [10, 50], (g) => `目的がある海域で ${g} 回勝利する`, (_r, c) => total(c, 'objectiveWin')),
  ...ladder('pacific_war', '南太平洋従軍章', 'campaign', [10, 50], (g) => `南太平洋で ${g} 回勝利する`, (_r, c) => total(c, 'winPacific')),
  ...ladder('atlantic_war', '北大西洋従軍章', 'campaign', [10, 50], (g) => `北大西洋で ${g} 回勝利する`, (_r, c) => total(c, 'winAtlantic')),
  ...ladder('med_war', '地中海従軍章', 'campaign', [10, 50], (g) => `地中海で ${g} 回勝利する`, (_r, c) => total(c, 'winMediterranean')),
  { id: 'blacksea', name: '黒海制覇章', description: '黒海戦域の全海域を攻略する', category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes('blacksea') ? 1 : 0), goal: 1 },
  ...ladder('blacksea_war', '黒海従軍章', 'campaign', [10, 50], (g) => `黒海で ${g} 回勝利する`, (_r, c) => total(c, 'winBlackSea')),
  ...ladder('training', '訓練章', 'campaign', [5, 30], (g) => `演習の訓練で ${g} 回勝利する`, (_r, c) => total(c, 'trainingWin')),
  // 七つの海 (#250): each sea added in 0.0.35, its battles, and the seven together (the inland seas aside).
  ...([['north_pacific', '北太平洋', 'winNorthPacific'], ['south_atlantic', '南大西洋', 'winSouthAtlantic'], ['indian', 'インド洋', 'winIndian'], ['arctic', '北極海', 'winArctic']] as const).flatMap(([t, name, event]): IMedalRule[] => [
    { id: t, name: `${name}制覇章`, description: `${name}の全海域を攻略する`, category: 'campaign', value: (_r, c) => (c.clearedTheaters.includes(t) ? 1 : 0), goal: 1 },
    ...ladder(`${t}_war`, `${name}従軍章`, 'campaign', [10, 50], (g) => `${name}で ${g} 回勝利する`, (_r, c) => total(c, event)),
  ]),
  // 遠洋章 (#293): the seas further along a navy's order are the hardest.
  ...ladder('far_seas', '遠洋章', 'campaign', [3, 4, 5], (g) => `1 か国で ${g} 番目に開く戦域の全海域を攻略する`, (_r, c) => c.farthestSea ?? 0),
  ...ladder('seas', '七つの海章', 'campaign', [1, 3, 7], (g) => (g === 7 ? '七つの海すべての全海域を攻略する' : `七つの海のうち ${g} つの全海域を攻略する`), (_r, c) => c.clearedTheaters.filter((t) => SEVEN_SEAS.includes(t)).length),
  ...ladder('baltic_war', 'バルト海従軍章', 'campaign', [10, 50], (g) => `バルト海で ${g} 回勝利する`, (_r, c) => total(c, 'winBaltic')),
  // 育成
  ...ladder('task_force', '機動部隊編成章', 'growth', [2, 4, 6], (g) => `空母を ${g} 隻保有する (どれか 1 か国)`, (_r, c) => c.carriersOwned ?? 0),
  // The 図鑑 numbers ships by type (#249): owning many kinds of ship.
  ...ladder('ship_types', '艦種章', 'growth', [3, 6, 9], (g) => `1 か国で ${g} 種類の艦種 (図鑑の No. の種別) の艦を保有する`, (_r, c) => c.shipTypes ?? 0),
  // 中分類 (#260): 高速戦艦・防空駆逐艦・装甲空母 … every kind of ship in its own right.
  ...ladder('mid_classes', '艦種分類章', 'growth', [6, 12, 18], (g) => `1 か国で ${g} 種類の中分類 (高速戦艦・防空駆逐艦など) の艦を保有する`, (_r, c) => c.midClasses ?? 0),
  ...ladder('escort_fleet', '海上護衛章', 'growth', [3, 8, 15], (g) => `海防艦・護衛駆逐艦を ${g} 隻保有する (どれか 1 か国)`, (_r, c) => c.escortsOwned ?? 0),
  ...ladder('class_set', '同型艦章', 'growth', [1, 3, 10], (g) => `1 か国で ${g} つの級の艦をすべてそろえる (例: 金剛型 4 隻)`, (_r, c) => c.classesComplete ?? 0),
  ...ladder('fleet', '艦隊章', 'growth', [5, 15, 30, 60, 100], (g) => `艦を ${g} 隻保有する (どれか 1 か国)`, (_r, c) => c.shipsOwned ?? 0),
  ...ladder('science', '技術章', 'growth', [5, 15, 30, 60, 100], (g) => `研究を ${g} 完了する (どれか 1 か国)`, (_r, c) => c.researchDone ?? 0),
  // Lv10 of a branch (#298): one branch, then most, then all of them.
  ...ladder('research_peak', '研究の極み章', 'growth', [1, 6, 13], (g) => (g === 13 ? '1 か国で全部門の研究を Lv10 まで終える' : `1 か国で ${g} 部門の研究を Lv10 まで終える`), (_r, c) => c.researchTop ?? 0),
  ...ladder('captains', '艦長章', 'growth', [3, 6, 9, 20, 30, 40, 50], (g) => (g >= 50 ? '1 つの国の艦長を全員 (50 人) そろえる' : `艦長を ${g} 人そろえる (どれか 1 か国)`), (_r, c) => c.captains ?? 0,
    ['三等', '二等', '一等', '特等', '名誉', '殊勲', '大綬']),
  // 出撃コスト (#306): the fleet right at its cap, or a light one.
  ...ladder('full_cost', '総力戦章', 'battle', [1, 10, 50], (g) => `作戦の海域で、出撃コストを上限ちょうどにして ${g} 回勝利する`, (_r, c) => total(c, 'fullCostWin')),
  ...ladder('light_cost', '軽快部隊章', 'battle', [1, 10, 50], (g) => `作戦の海域で、出撃コストを上限の半分以下にして ${g} 回勝利する`, (_r, c) => total(c, 'lightCostWin')),
  ...ladder('underdog', '寡兵の勝利章', 'battle', [1, 5, 20], (g) => `作戦の海域で、敵の 0.6 倍以下の戦力で ${g} 回勝利する`, (_r, c) => total(c, 'underdogWin')),
  ...ladder('spotless', '無傷の完勝章', 'battle', [1, 10, 50], (g) => `喪失なし・残り耐久 95% 以上で ${g} 回勝利する`, (_r, c) => total(c, 'flawlessWin')),
  ...ladder('land_attack', '対地攻撃章', 'battle', [10, 50, 200], (g) => `陸上目標 (砲台・飛行場など) を ${g} 個破壊する`, (_r, c) => total(c, 'landKill')),
  ...ladder('anti_air', '対空射撃章', 'battle', [20, 100, 500], (g) => `敵機を ${g} 機撃墜する`, (_r, c) => total(c, 'planesDown')),
  ...ladder('captain_ace', '撃沈王章', 'growth', [10, 50, 150], (g) => `1 人の艦長の艦で ${g} 隻撃沈する`, (_r, c) => c.captainSinks ?? 0),
  ...ladder('mentor', '名艦長章', 'growth', [10, 30, 60, 100], (g) => `艦長を Lv${g} に育てる`, (_r, c) => c.captainLevel ?? 0),
  ...ladder('s_recruiter', '完勝の将章', 'growth', [5, 15], (g) => `S 評価と昇進で艦長を ${g} 名迎える`, (_r, c) => total(c, 'captainJoin')),
  ...ladder('instructor', '教官章', 'growth', [1, 10, 30], (g) => `艦長にスキルを ${g} 回習得させる`, (_r, c) => total(c, 'learnSkill')),
  ...ladder('refit_branch', '改造方向章', 'growth', [1, 5, 15], (g) => `改三の方向 (甲・乙・丙) を選んで ${g} 隻改造する`, (_r, c) => total(c, 'refitBranch')),
  ...ladder('special_branch', '匠の改装章', 'growth', [1, 5], (g) => `専用の改装を持つ艦 (大和・長門 …) で改三の方向を ${g} 隻選ぶ`, (_r, c) => total(c, 'specialBranch')),
  ...ladder('refit_rebranch', '改装の匠章', 'growth', [1, 3, 10], (g) => `改造を終えた艦の方向を ${g} 回変える`, (_r, c) => total(c, 'refitRebranch')),
  ...ladder('refitter', '改造章', 'growth', [1, 10, 30], (g) => `艦を ${g} 回改造する`, (_r, c) => total(c, 'refit')),
  ...ladder('promotion', '昇進章', 'growth', [6, 8, 11, 13], (g) => `階級を ${({ 6: '少佐', 8: '大佐', 11: '中将', 13: '元帥' } as Record<number, string>)[g]}まで上げる`, (_r, c) => c.rankIndex ?? 0),
  // 軍港・工廠
  ...ladder('shipwright', '造船章', 'base', [1, 10, 50], (g) => `艦を ${g} 隻建造する`, (_r, c) => total(c, 'build')),
  ...ladder('list_search', '捜索章', 'special', [1, 30], (g) => `一覧で艦を名前で ${g} 回検索する`, (_r, c) => total(c, 'listSearch')),
  ...ladder('build_done', '竣工章', 'base', [5, 30, 100], (g) => `建造した艦が ${g} 隻竣工する`, (_r, c) => total(c, 'buildDone')),
  ...ladder('rush_work', '突貫工事章', 'base', [2, 3], (g) => `1 つの軍港で施設を ${g} つ同時に建設する`, (_r, c) => c.parallelFacilities ?? 0),
  ...ladder('dock_expansion', '船渠拡張章', 'base', [4, 6, 8], (g) => `ドックを ${g} 本にする (全軍港の合計)`, (_r, c) => c.maxDocks ?? 0),
  // A new base starts with one dock (#244): the second is the first step.
  { id: 'second_dock', name: '第二船渠章', description: 'ドックを 2 本にする (全軍港の合計)', category: 'base', value: (_r, c) => c.maxDocks ?? 0, goal: 2 },
  { id: 'stockpile', name: '大備蓄章', description: '4 つの資源をすべて保有上限まで貯める', category: 'base', value: (_r, c) => c.fullStock ?? 0, goal: 1 },
  ...ladder('warehouse', '備蓄拡張章', 'base', [20000, 40000], (g) => `製鋼所で鋼材の保有上限を ${g.toLocaleString()} にする`, (_r, c) => c.steelCap ?? 0),
  ...ladder('harbor_works', '築港章', 'base', [2, 4, 5, 6], (g) => `1 か国で軍港を ${g} つ開く (工事で開港)`, (_r, c) => c.basesOpen ?? 0),
  ...ladder('supply_depot', '補給基地章', 'base', [3, 5], (g) => `燃料タンク・弾薬庫・製鋼所・航空基地をすべて Lv${g} 以上にする`, (_r, c) => c.supplyLevel ?? 0),
  ...ladder('dockyard', '船渠章', 'base', [10, 100, 300], (g) => `損傷艦を ${g} 隻入渠させる`, (_r, c) => total(c, 'repair')),
  ...ladder('builder', '軍港建設章', 'base', [5, 15, 30], (g) => `軍港の施設を合計 Lv${g} にする`, (_r, c) => c.facilityLevels ?? 0),
  ...ladder('patrol', '哨戒章', 'base', [10, 100, 300, 1000], (g) => `攻略済みの海域を ${g} 回掃討する`, (_r, c) => total(c, 'sweep')),
  // 特殊
  ...ladder('event_quest', 'イベント任務章', 'special', [3, 20, 80], (g) => `イベント任務を ${g} 回達成する`, (_r, c) => total(c, 'eventQuestClaim')),
  ...ladder('event_tour', 'イベント巡り章', 'special', [3, 7], (g) => `${g} 種類のイベントの開催中に勝利する`, (_r, c) => EVENT_KINDS.filter((k) => total(c, `event_${k}`) > 0).length),
  ...ladder('veteran_player', '古参章', 'special', [1, 3, 10], (g) => `新しい版を ${g} 回迎える (タイトルの更新内容)`, (_r, c) => total(c, 'versionUpdate')),
  ...ladder('nations', '連合章', 'special', [2, 4, 7], (g) => `${g} か国で艦隊を率いる`, (_r, c) => c.nationsPlayed ?? 0),
  ...ladder('torpedo_squadron', '水雷戦隊章', 'special', [10, 50], (g) => `駆逐艦が旗艦の艦隊で ${g} 回勝利する`, (_r, c) => total(c, 'ddFlagWin')),
  ...ladder('drill', '演習章', 'special', [20, 100], (g) => `演習で ${g} 回勝利する`, (_r, c) => total(c, 'exerciseWin')),
  // 0.0.57 (#404): the enemy brings as many fleets as the player.
  // 0.0.58 (#401): おまかせ開発 is a lucky dip.
  // 0.0.59 (#386): an ally's plans, shared after a win beside it.
  ...ladder('lend_lease', '供与章', 'special', [1, 10], (g) => `友軍の国の設計図の断片を ${g} 個もらう`, (_r, c) => total(c, 'allyFragment')),
  ...ladder('lucky_dip', '福引章', 'special', [1, 10, 30], (g) => `おまかせ開発で当たり (2 つ) を ${g} 回出す`, (_r, c) => total(c, 'luckyDevelop')),
  ...ladder('grand_drill', '総力演習章', 'special', [1, 5, 20], (g) => `3 艦隊以上どうしの演習で ${g} 回勝利する`, (_r, c) => total(c, 'fleetExerciseWin')),
  ...ladder('historian', '戦史章', 'special', [3, 6, 10, ALL_SCENARIOS.length], (g) => `史実のシナリオを ${g} 種類勝利する`, (r) => scenarioWins(r).won),
  ...ladder('both_sides', '両陣営章', 'special', [1, 5], (g) => `史実のシナリオ ${g} 種類で両方の陣営から勝利する`, (r) => scenarioWins(r).bothSides),
  ...ladder('history_battles', '史実従軍章', 'special', [10, 50], (g) => `史実のシナリオで ${g} 回勝利する`, (r) => r.byMode?.scenario?.victories ?? 0),
  ...ladder('overturn', '史実を覆す章', 'special', [3, ALL_SCENARIOS.filter((sc) => sc.history && sc.history.winner !== 'draw').length], (g) => `史実で負けた側で、史実のシナリオ ${g} 種類に勝利する`, (r) => overturnedCount(r)),
  { id: 'chronicler', name: '歴史家章', description: `史実のシナリオ ${ALL_SCENARIOS.length} 種類すべてを両方の陣営で遊ぶ`, category: 'special', value: (r) => bothSidesPlayed(r), goal: ALL_SCENARIOS.length },
  ...([['pacific', '太平洋'], ['atlantic', '大西洋'], ['mediterranean', '地中海'], ['arctic', '北極海'], ['baltic', 'バルト海'], ['blacksea', '黒海']] as const).map(([t, name]): IMedalRule => ({
    id: `history_${t}`, name: `${name}戦史章`, description: `${name}の史実のシナリオすべてに勝利する`, category: 'special', value: (r) => theaterWins(r, t), goal: 1,
  })),
  ...ladder('unscathed', '無傷章', 'special', [10, 50], (g) => `艦を失わずに ${g} 回勝利する (任務の記録)`, (_r, c) => total(c, 'perfectWin')),
  // Items used (#315): books on captains, 高速修理材 and 高速建造材.
  ...ladder('books_used', '教本章', 'growth', [1, 10, 30], (g) => `艦長教本を ${g} 冊使う`, (_r, c) => total(c, 'bookUse')),
  ...ladder('manual_use', '教範章', 'growth', [5, 30, 100], (g) => `訓練教範を ${g} 冊使う`, (_r, c) => total(c, 'manualUse')),
  // 複数艦隊 (#84) and 友軍艦隊 (#64)
  ...ladder('combined_fleet', '連合艦隊章', 'battle', [1, 20, 100], (g) => `作戦の海域で、支援艦隊と一緒に ${g} 回勝利する`, (_r, c) => total(c, 'multiFleetWin')),
  ...ladder('allied', '友軍章', 'battle', [1, 5, 20], (g) => `友軍艦隊と一緒に ${g} 回勝利する`, (_r, c) => total(c, 'allyWin')),
  // 遠征 (#41) and 寮舎 (#57)
  ...ladder('expedition', '遠征章', 'growth', [5, 50, 300], (g) => `遠征から ${g} 回帰還する`, (_r, c) => total(c, 'expeditionDone')),
  ...ladder('dorm', '寮舎章', 'growth', [10, 100, 500], (g) => `寮舎で延べ ${g} 時間訓練する`, (_r, c) => total(c, 'dormHours')),
  // 遠征先 (#359): one new expedition a rank, 13 in all.
  ...ladder('expedition_kinds', '遠征先章', 'growth', [5, 13], (g) => (g >= 13 ? 'すべての遠征先 (13 か所) に艦を送る' : `${g} か所の遠征先に艦を送る`), (_r, c) => c.expeditionKinds ?? 0),
  // 0.0.48 装備と資材: scrapping (#42), equipment (#55), parts and blueprints (#150), the superweapon sea (#148), aircraft and
  // aces (#87), ground weapons (#251), consumables (#47).
  ...ladder('scrap', '解体章', 'base', [1, 10, 50], (g) => `艦を ${g} 隻解体する`, (_r, c) => total(c, 'scrap')),
  ...ladder('develop', '装備開発章', 'base', [5, 30, 100], (g) => `工廠で装備を ${g} 個開発する`, (_r, c) => total(c, 'develop')),
  ...ladder('equipment_kinds', '装備収集章', 'base', [5, 15, 25], (g) => `${g} 種類の装備を持つ (付けている分も数える)`, (_r, c) => c.equipmentKinds ?? 0),
  ...ladder('part_drop', '部品回収章', 'battle', [1, 20, 100], (g) => `沈めた敵から部品を ${g} 個回収する`, (_r, c) => total(c, 'partDrop')),
  ...ladder('blueprint', '設計図章', 'special', [1, 5, 20], (g) => `超兵器の設計図の断片を ${g} 枚集める`, (_r, c) => total(c, 'blueprint')),
  ...ladder('own_superweapon', '超兵器建造章', 'special', [1], () => '設計図から自国の超兵器を建造する', (_r, c) => c.ownSuperweapon ?? 0),
  ...ladder('superweapon_sea', '超兵器海域章', 'campaign', [1, 10, 30], (g) => `超兵器海域で ${g} 回勝利する`, (_r, c) => total(c, 'swAreaWin')),
  ...ladder('aircraft_dev', '航空機開発章', 'base', [1, 5, 10], (g) => `新しい艦載機を ${g} 機種開発する`, (_r, c) => total(c, 'aircraftDev')),
  // 航空の殿堂 (#408): models developed, every navy's together (carrier and land planes and flying boats).
  ...ladder('aircraft_hall', '航空の殿堂', 'base', [30, 60, AIRCRAFT_TOTAL], (g) => `航空機を ${g} 機種開発する (全ての国で)`, (_r, c) => c.aircraftDeveloped ?? 0),
  ...ladder('aircraft_complete', '全機種配備章', 'base', [1], () => '自国の艦載機をすべて開発する', (_r, c) => c.aircraftComplete ?? 0),
  ...ladder('air_ace', 'エース章', 'growth', [1, 3, 6], (g) => `空母の航空隊に ${g} 人のエースを迎える`, (_r, c) => total(c, 'aceBorn')),
  ...ladder('ground_weapon', '地上兵器撃破章', 'battle', [10, 50, 200], (g) => `国ごとの地上兵器 (要塞砲・高射砲陣地など) を ${g} 個破壊する`, (_r, c) => c.groundTotal ?? 0),
  ...ladder('ground_kinds', '地上兵器図鑑章', 'battle', [6, 21, 42, GROUND_WEAPONS.length], (g) => (g >= GROUND_WEAPONS.length ? `すべての地上兵器 (${g} 種) を破壊する` : `${g} 種類の地上兵器を破壊する`), (_r, c) => c.groundKinds ?? 0),
  // 0.0.49 音: the battle log after a fight (#106).
  ...ladder('battle_log', '戦闘記録章', 'battle', [1, 10, 50], (g) => `結果画面で戦闘ログを ${g} 回読む`, (_r, c) => total(c, 'logView')),
  // 0.0.50: forward bases (#373)
  ...ladder('forward_base', '基地開設章', 'base', [1, 3, 5], (g) => `基地を ${g} つ開く`, (_r, c) => total(c, 'forwardBaseOpened')),
  ...ladder('front_works', '前線整備章', 'base', [5, 15, 30], (g) => `基地の施設を ${g} 回作る・強化する`, (_r, c) => total(c, 'forwardFacility')),
  ...ladder('base_air', '基地航空隊章', 'battle', [3, 15, 50], (g) => `基地航空隊の攻撃隊を ${g} 回送る`, (_r, c) => total(c, 'baseAirStrike')),
  // 0.0.51 通算の記録と称号 (#92)
  ...ladder('voyage', '航海章', 'battle', [1000, 10000, 50000], (g) => `艦隊で累計 ${g.toLocaleString()} 海里を航行する`, (r) => career(r).distanceNm),
  ...ladder('gunnery', '砲術章', 'battle', [500, 5000, 30000], (g) => `主砲・副砲を累計 ${g.toLocaleString()} 発命中させる`, (r) => career(r).shellHits),
  ...ladder('torpedo_hits', '雷撃章', 'battle', [20, 200, 1000], (g) => `魚雷を累計 ${g.toLocaleString()} 本命中させる`, (r) => career(r).torpedoHits),
  ...ladder('marksman', '名射手章', 'battle', [25, 35, 45], (g) => `主砲・副砲の命中率 ${g}% 以上 (${MARKSMAN_SHOTS.toLocaleString()} 発以上撃って)`,
    (r) => (career(r).shellsFired >= MARKSMAN_SHOTS ? Math.floor(hitRate(career(r).shellHits, career(r).shellsFired) ?? 0) : 0)),
  ...ladder('multi_sink', '一網打尽章', 'sink', [3, 5, 8], (g) => `1 回の戦闘で敵艦を ${g} 隻撃沈する`, (r) => career(r).mostSunk),
  ...ladder('battle_hours', '戦闘時間章', 'battle', [1, 10, 50], (g) => `戦闘を累計 ${g} 時間戦う`, (r) => Math.floor(career(r).battleSec / 3600)),
  ...ladder('titles', '称号章', 'special', [3, 10, 20], (g) => `称号を ${g} 個得る`, (r) => earnedTitles(r.medals).length),
  // 0.0.51 艦の個性 (#58)
  ...ladder('fleet_tech', '艦隊技術章', 'growth', [3, 10, 20, 25], (g) => (g >= 25 ? '1 つの国で、全艦種の艦隊技術を Lv5 にする' : `1 つの国で、艦隊技術の Lv を合わせて ${g} にする`), (_r, c) => c.techLevels ?? 0),
  // 0.0.51 艦長の特性 (#252): traits earned by one nation's captains, added up
  ...ladder('captain_traits', '特性章', 'growth', [1, 10, 30], (g) => `艦長の特性を合わせて ${g} 個得る (どれか 1 か国)`, (_r, c) => c.captainTraits ?? 0),
  ...ladder('ship_skill', '固有スキル章', 'battle', [5, 50, 200], (g) => `艦の固有スキルが ${g} 回働く (幸運・不屈)`, (_r, c) => total(c, 'skillProc')),
  ...ladder('consumable', '消耗品章', 'battle', [10, 100, 500], (g) => `消耗品 (応急修理・煙幕など) を ${g} 回使う`, (_r, c) => total(c, 'consumableUse')),
  // 遠征用の編成 (#337): expeditions sent with a group the player chose.
  ...ladder('expedition_pick', '遠征編成章', 'growth', [3, 30], (g) => `艦を選んで遠征を ${g} 回送り出す`, (_r, c) => total(c, 'expeditionPicked')),
  // 士気 (#54)
  ...ladder('supply', '給糧章', 'growth', [3, 20, 60, 150], (g) => `給糧艦を ${g} 隻使う`, (_r, c) => total(c, 'supplyUse')),
  ...ladder('sparkle', '意気軒昂章', 'battle', [5, 30, 100], (g) => `作戦の海域で、全艦の士気 70 以上で ${g} 回勝利する`, (_r, c) => total(c, 'sparkleWin')),
  ...ladder('fast_repair', '応急修理章', 'base', [10, 50, 200], (g) => `高速修理材を ${g} 個使う`, (_r, c) => total(c, 'fastRepairUse')),
  // 自動編成 (#357): fleets the admiral had picked for them.
  ...ladder('auto_fleet', '自動編成章', 'battle', [10, 100], (g) => `自動編成で艦隊を ${g} 回組む`, (_r, c) => total(c, 'autoFleet')),
  // 高速修理を資材で (#356): the price grows with the time left.
  ...ladder('rush_repair', '突貫修理章', 'base', [5, 50], (g) => `資材で高速修理を ${g} 回する`, (_r, c) => total(c, 'fastRepairPaid')),
  ...ladder('fast_build', '突貫建造章', 'base', [10, 50, 200], (g) => `高速建造材を ${g} 個使う (建造・軍港の工事)`, (_r, c) => total(c, 'fastBuildUse')),
  ...ladder('merchant', '資源商人章', 'base', [5, 50, 200], (g) => `ショップで資源を ${g} 回売る`, (_r, c) => total(c, 'shopSell')),
  ...ladder('shopper', '御用達章', 'base', [5, 30, 100], (g) => `ショップで ${g} 回買い物をする`, (_r, c) => total(c, 'shopBuy')),
  ...ladder('treasury', '蓄財章', 'special', [5000, 50000, 200000], (g) => `ゴールドを累計 ${g.toLocaleString()} 手に入れる`, (_r, c) => c.goldEarned ?? 0),
  ...ladder('fire_flood', '火攻め章', 'battle', [20, 100, 400], (g) => `敵艦に火災・浸水を ${g} 回起こす`, (_r, c) => total(c, 'fireSet')),
  ...ladder('airfield', '飛行場制圧章', 'battle', [3, 15, 50], (g) => `敵の飛行場を ${g} か所破壊する`, (_r, c) => total(c, 'airfieldDown')),
  ...ladder('superweapon_slayer', '超兵器撃沈章', 'sink', [1, 5, 20], (g) => `超兵器を ${g} 隻撃沈する`, (_r, c) => total(c, 'superweaponSunk')),
  ...ladder('hard_mode', '精鋭章', 'battle', [10, 50, 200], (g) => `難易度「難しい」で ${g} 回勝利する`, (_r, c) => total(c, 'hardWin')),
  // 0.0.52 国家方針 (#49)・架空艦 (#309)・設計艦 (#51)・装備改修と換装・他国の設計図 (#368)
  ...ladder('focus', '国家方針章', 'growth', [1, 4, 9], (g) => `1 つの国で、国家方針を ${g} つ終える`, (_r, c) => c.focusDone ?? 0),
  ...ladder('focus_reset', '方針転換章', 'growth', [1], () => '国家方針を見直す', (_r, c) => total(c, 'focusReset')),
  ...ladder('planned', '計画艦章', 'base', [1, 4, 10], (g) => `計画艦・未成艦 (架空艦) を 1 つの国で ${g} 隻持つ`, (_r, c) => c.plannedOwned ?? 0),
  ...ladder('designer', '設計章', 'base', [1, 3, 5], (g) => `1 つの国で、艦を ${g} 隻設計する`, (_r, c) => c.designsDrawn ?? 0),
  // 0.0.73 遠征と哨戒 (#445): sectors sailed by expeditions, enemies found by patrols
  ...ladder('expedition_voyage', '遠洋航海章', 'base', [100, 1000, 5000], (g) => `遠征で ${g} 区画を航海する`, (_r, c) => total(c, 'expeditionSectors')),
  ...ladder('patrol_eye', '哨戒章', 'campaign', [1, 20, 100], (g) => `哨戒の艦隊で敵を ${g} 回見つける`, (_r, c) => total(c, 'patrolSighting')),
  // 0.0.75 制空権・補給線 (#445 #50): skies held, ships struck from the air, harbours struck, enemies found from the air,
  // regions the supply reaches, forward bases on strongholds taken
  ...ladder('air_superior', '制空章', 'campaign', [3, 10, 25], (g) => `1 つの国で、${g} の空の地方の制空権を 60% 以上にする`, (_r, c) => c.airHeld ?? 0),
  ...ladder('air_striker', '対艦攻撃章', 'campaign', [1, 10, 50], (g) => `基地航空隊の対艦攻撃で敵艦隊を ${g} 回攻撃する`, (_r, c) => total(c, 'airStrike')),
  ...ladder('port_raid', '港湾攻撃章', 'campaign', [1, 10, 30], (g) => `基地航空隊で敵の港を ${g} 回攻撃する`, (_r, c) => total(c, 'portStrike')),
  ...ladder('air_recon', '航空索敵章', 'campaign', [1, 20, 100], (g) => `基地航空隊の索敵で敵を ${g} 回見つける`, (_r, c) => total(c, 'airRecon')),
  ...ladder('supply_line', '補給線章', 'campaign', [5, 15, 30], (g) => `1 つの国で、補給線を ${g} の海の地方に届かせる`, (_r, c) => c.suppliedRegions ?? 0),
  ...ladder('outpost', '前線基地章', 'campaign', [1], () => '要塞を落とした島に前線基地を置く', (_r, c) => c.outposts ?? 0),
  // 0.0.74 制海権 (#445): regions held at 50%+, counterattacks beaten at sea, convoys sunk on 通商破壊, hours of 船団護衛,
  // enemies intercepted, mines laid and seas swept, ship-hours trained
  ...ladder('region_held', '海上優勢章', 'campaign', [5, 15, 30], (g) => `1 つの国で、${g} の海の地方の制海権を 50% 以上にする`, (_r, c) => c.regionsHeld ?? 0),
  ...ladder('counter_repel', '反攻撃退章', 'campaign', [1, 5, 20], (g) => `海の上で敵の反攻艦隊を ${g} 回撃退する`, (_r, c) => total(c, 'counterRepel')),
  ...ladder('commerce_raider', '通商破壊章', 'campaign', [1, 10, 50], (g) => `通商破壊の任務で敵の船団を ${g} 回沈める`, (_r, c) => total(c, 'dutyRaid')),
  ...ladder('convoy_guard', '船団護衛章', 'campaign', [6, 60, 300], (g) => `船団護衛の任務で ${g} 時間 (世界の時間) 護衛する`, (_r, c) => total(c, 'escortHours')),
  ...ladder('interceptor', '迎撃章', 'campaign', [1, 10, 50], (g) => `迎撃の艦隊で敵に ${g} 回勝つ`, (_r, c) => total(c, 'interceptWin')),
  ...ladder('mine_war', '機雷戦章', 'campaign', [1, 10, 30], (g) => `機雷敷設か掃海を ${g} 回する`, (_r, c) => total(c, 'mineLaid') + total(c, 'seaSwept')),
  ...ladder('training_cruise', '訓練章', 'base', [60, 600, 3000], (g) => `訓練の任務で ${g} 隻・時間 訓練する`, (_r, c) => total(c, 'trainHours')),
  // 0.0.72 動く世界 (#445): resident convoys raided, running patrols caught, the helm moved to another fleet
  ...ladder('convoy_raider', '船団襲撃章', 'campaign', [1, 10, 50], (g) => `広い海で敵の船団を ${g} 回襲う`, (_r, c) => total(c, 'convoyRaid')),
  ...ladder('pursuit', '追撃戦章', 'battle', [1, 10, 30], (g) => `逃げる敵の巡回艦隊に ${g} 回勝つ`, (_r, c) => total(c, 'chaseWin')),
  ...ladder('fleet_command', '指揮章', 'campaign', [1, 10, 50], (g) => `海図の艦隊の一覧から、別の艦隊に指揮を ${g} 回移す`, (_r, c) => total(c, 'commandSwitch')),
  // 0.0.71 主砲 2 基と設計段階 (#416)・セーブの書き出し (#116)
  ...ladder('twin_main', '二砲章', 'base', [1, 3], (g) => `1 つの国で、主砲を 2 基載せた艦を ${g} 隻設計する`, (_r, c) => c.twinMainDesigns ?? 0),
  ...ladder('design_stage', '設計段階章', 'base', [1, 2, 3], (g) => `設計段階 ${g} に上がる`, (_r, c) => c.designStage ?? 0),
  ...ladder('save_export', '書き出し章', 'special', [1, 10, 30], (g) => `セーブを ${g} 回書き出す (コピーかファイル)`, (_r, c) => total(c, 'saveExport')),
  ...ladder('design_built', '設計艦竣工章', 'base', [1, 5], (g) => `設計した艦を ${g} 隻建造する`, (_r, c) => c.designsOwned ?? 0),
  ...ladder('improve', '改修章', 'base', [10, 50, 200], (g) => `装備を ${g} 回改修する`, (_r, c) => total(c, 'equipImprove')),
  ...ladder('improve_max', '改修の極み章', 'base', [5, 10], (g) => `装備を 1 つ ★${g} まで改修する`, (_r, c) => c.equipStarsMax ?? 0),
  ...ladder('gun_swap', '換装章', 'base', [1, 10], (g) => `主砲の型を ${g} 回載せ替える`, (_r, c) => total(c, 'gunSwap')),
  ...ladder('foreign_plans', '他国の設計図章', 'battle', [5, 30, 100], (g) => `他国の設計図の断片を ${g} 個手に入れる`, (_r, c) => total(c, 'foreignFragment')),
  // 0.0.61 (#426): the submarines' sinkings (the 潜水 research asks for them), the new 水上機母艦 and 大型空母.
  ...ladder('sub_ace', '潜水艦戦章', 'battle', [5, 30], (g) => `潜水艦で敵艦を ${g} 隻沈める`, (_r, c) => total(c, 'subSink')),
  ...ladder('tender_win', '水上機母艦章', 'battle', [10], (g) => `水上機母艦を入れた艦隊で ${g} 回勝つ`, (_r, c) => total(c, 'tenderWin')),
  // 熟読章 (#425): every screen's help read to its last page.
  ...ladder('help_reader', '熟読章', 'base', [SCREEN_HELP.length], (g) => `画面のヘルプを ${g} 画面ぶん最後まで読む`, (_r, c) => total(c, 'helpRead')),
  ...ladder('expedition_training', '遠征練成章', 'base', [100, 500], (g) => `遠征で熟練度を ${g} ためる`, (_r, c) => total(c, 'expeditionProficiency')),
  // 0.0.63 艦ごとの戦歴 (#416)
  ...ladder('ship_ace', '百戦錬磨章', 'battle', [10, 50, 150], (g) => `1 隻の艦で、敵艦を ${g} 隻沈める`, (_r, c) => c.bestShipSinks ?? 0),
  // 0.0.63 国の道 (#416)
  ...ladder('national_way', '国の道章', 'growth', [1, 3, 7], (g) => `${g} か国で、国家方針の国の道を最後まで進める`, (_r, c) => c.waysDone ?? 0),
  // 0.0.64 記念日と特別海域 (#416)
  ...ladder('anniversary', '記念日章', 'campaign', [1, 5, 20], (g) => `記念日に、その日の史実の海戦で ${g} 回勝つ`, (_r, c) => total(c, 'anniversaryWin')),
  ...ladder('special_sea', '特別海域章', 'campaign', [1, 5, 20], (g) => `週替わりの特別海域で ${g} 回勝つ`, (_r, c) => total(c, 'specialWin')),
  // 0.0.65 外洋 (#65)
  ...ladder('world_win', '外洋航海章', 'campaign', [1, 20, 100], (g) => `外洋で敵艦隊に ${g} 回勝つ`, (_r, c) => total(c, 'worldWin')),
  ...ladder('world_far', '遠洋章', 'campaign', [5, 8, 10], (g) => `外洋の危険度 ${g} の海で勝つ`, (_r, c) => c.worldBest ?? 0),
  // 0.0.67 外洋の第 3 段階 (#65)
  ...ladder('world_control', '制海章', 'campaign', [1, 10, 40], (g) => `外洋の輪の制海権を ${g} 回取る`, (_r, c) => total(c, 'worldControl')),
  ...ladder('patrol_win', '友軍連携章', 'campaign', [1, 10, 50], (g) => `外洋で友軍の巡回艦隊と ${g} 回勝つ`, (_r, c) => total(c, 'patrolWin')),
  ...ladder('historic_win', '史実再現章', 'campaign', [1, 10, 30], (g) => `史実の年表の作戦に、海の上で ${g} 回勝つ`, (_r, c) => total(c, 'historicWin')),
  // 0.0.76 世界の出来事 (#445 #50)
  ...ladder('chronicle', '史実の作戦章', 'campaign', [1, 10, 50], (g) => `史実の年表の作戦を ${g} 回終える (勝ち負けは問わない)`, (_r, c) => total(c, 'chronicleDone')),
  ...ladder('sea_overturn', '歴史改変章', 'campaign', [1, 5, 20], (g) => `史実では敵が勝った作戦に、海の上で ${g} 回勝つ`, (_r, c) => total(c, 'chronicleOverturn')),
  ...ladder('discovery', '発見章', 'campaign', [1, 20, 100], (g) => `1 か国で沈没船・未知の島・遭難した艦長を合わせて ${g} 回見つける`, (_r, c) => c.discoveries ?? 0),
  ...ladder('world_tour', '世界一周章', 'campaign', [3, 6, 9], (g) => (g >= 9 ? '1 か国で 9 つの戦域すべての海に入る' : `1 か国で ${g} つの戦域の海に入る`), (_r, c) => c.theatersEntered ?? 0),
  // 0.0.68 本当のオープンワールド (#445)
  ...ladder('ocean_voyage', '大洋航海章', 'campaign', [10, 100, 500], (g) => `広い海を ${g} 区画走る`, (_r, c) => c.openSeaSectors ?? 0),
  ...ladder('chart_maker', '海図作成章', 'campaign', [50, 300, 1000], (g) => `1 か国で広い海を ${g} 区画探索する`, (_r, c) => c.openSeaExplored ?? 0),
  // 0.0.69 海の上の戦いと停泊 (#445)
  ...ladder('sea_area', '洋上攻略章', 'campaign', [1, 10, 50], (g) => `広い海の作戦海域で ${g} 回勝つ`, (_r, c) => total(c, 'seaAreaWin')),
  ...ladder('sea_group', '遭遇戦章', 'campaign', [1, 20, 100], (g) => `広い海で出会った敵艦隊に ${g} 回勝つ`, (_r, c) => total(c, 'seaGroupWin')),
  ...ladder('anchored_away', '前進停泊章', 'campaign', [1, 10, 30], (g) => `軍港の外の基地に ${g} 回入港する`, (_r, c) => total(c, 'anchoredAway')),
  // 0.0.70: every objective at sea, the practice grounds, fleets parted and joined again
  ...ladder('sea_objective', '洋上作戦章', 'campaign', [1, 10, 30], (g) => `広い海で目標のある作戦海域を ${g} 回攻略する (殲滅以外)`, (_r, c) => total(c, 'seaObjectiveWin')),
  ...ladder('drill_ground', '演習場章', 'campaign', [1, 20, 100], (g) => `訓練海域か演習場で ${g} 回勝つ`, (_r, c) => total(c, 'drillWin')),
  ...ladder('detach', '分離章', 'campaign', [1, 10, 30], (g) => `艦隊から艦を ${g} 回分離する (帰投・待機)`, (_r, c) => total(c, 'fleetDetached')),
  ...ladder('rejoin', '合流章', 'campaign', [1, 10], (g) => `待機していた艦を ${g} 回合流させる`, (_r, c) => total(c, 'fleetJoined')),
  // 0.0.66 外洋の第 2 段階 (#65)
  ...ladder('port_call', '寄港章', 'campaign', [1, 10, 50], (g) => `外洋で港に ${g} 回寄る`, (_r, c) => total(c, 'portCall')),
  ...ladder('resource_run', '資源輸送章', 'campaign', [1, 20, 100], (g) => `外洋の資源の場所に ${g} 回寄る`, (_r, c) => total(c, 'resourceRun')),
  ...ladder('fort_taken', '要塞攻略章', 'campaign', [1, 5, 20], (g) => `外洋の敵の要塞を ${g} 回落とす`, (_r, c) => total(c, 'fortTaken')),
  // 0.0.64 海の障害と上陸支援 (#368)
  ...ladder('mine_sweeper', '掃海章', 'battle', [1, 10, 50], (g) => `機雷原を ${g} か所掃海する`, (_r, c) => total(c, 'mineSwept')),
  ...ladder('landing', '上陸支援章', 'battle', [1, 10, 40], (g) => `対地攻撃で上陸部隊を ${g} 回送る`, (_r, c) => total(c, 'landingStrike')),
  // 0.0.62 制海権と敵の反攻 (#50)
  ...ladder('sea_held', '制海権章', 'campaign', [10, 30, 60], (g) => `1 つの国で、${g} か所の海域の制海権を持つ`, (_r, c) => c.seasHeld ?? 0),
  ...ladder('sea_defender', '防衛章', 'campaign', [3, 15, 50], (g) => `敵の反攻から海域を ${g} 回守る`, (_r, c) => total(c, 'defenseWin')),
  ...ladder('sea_retake', '奪還章', 'campaign', [1, 10], (g) => `敵に奪われた海域を ${g} 回取り返す`, (_r, c) => total(c, 'seaRetake')),
  ...ladder('large_carrier_flag', '大型空母章', 'battle', [10], (g) => `大型空母を旗艦にして ${g} 回勝つ`, (_r, c) => total(c, 'largeCarrierFlagWin')),
  // 旗艦の誉れ (#419): wins with a favourite as the flagship.
  ...ladder('favorite_flag', '旗艦の誉れ', 'battle', [10, 50], (g) => `お気に入りの艦を旗艦にして ${g} 回勝つ`, (_r, c) => total(c, 'favoriteFlagWin')),
  ...ladder('foreign_ship', '他国艦章', 'base', [1, 5, 10], (g) => `他国の艦を ${g} 隻建造する`, (_r, c) => c.foreignOwned ?? 0),
  ...ladder('quest_clerk', '任務精励章', 'special', [50, 300, 1000], (g) => `任務を ${g} 件達成する (報酬を受け取る)`, (_r, c) => total(c, 'questClaim')),
  // 任務 (#158): awarded only by claiming the quest that names them
  ...([
    ['q_win200', '不敗の勲章', '任務「不敗の艦隊」を達成する'], ['q_sink500', '五百隻撃沈記念章', '任務「五百隻撃沈」を達成する'],
    ['q_bb50', '戦艦の天敵章', '任務「戦艦の天敵」を達成する'], ['q_cv30', '機動部隊の天敵章', '任務「機動部隊の天敵」を達成する'],
    ['q_ss60', '海の狩人章', '任務「海の狩人」を達成する'], ['q_night20', '夜の支配者章', '任務「夜の支配者」を達成する'],
    ['q_s30', '名将章', '任務「完勝の名将」を達成する'], ['q_objective20', '作戦の達人章', '任務「作戦の達人」を達成する'],
    ['q_ddflag20', '水雷戦隊司令章', '任務「水雷戦隊司令」を達成する'], ['q_build10', '造船所の顔章', '任務「造船所の顔」を達成する'],
    ['q_research10', '技術立国章', '任務「技術立国」を達成する'], ['q_facility10', '軍港の建設者章', '任務「軍港の建設者」を達成する'],
    ['q_captain30', '名艦長の師章', '任務「名艦長の師」を達成する'],
    // 0.0.55 (#385): each event's last quest.
    ['q_event_double', '好機の完遂章', 'イベント任務「報酬 2 倍の完遂」を達成する'], ['q_event_steel', '鋼材祭りの完遂章', 'イベント任務「鋼材祭りの完遂」を達成する'],
    ['q_event_training', '猛訓練の完遂章', 'イベント任務「熟練度ブーストの完遂」を達成する'], ['q_event_repair', '総点検の完遂章', 'イベント任務「入渠半額の完遂」を達成する'],
    ['q_event_fuel', '燃料祭りの完遂章', 'イベント任務「燃料祭りの完遂」を達成する'], ['q_event_ammo', '弾薬祭りの完遂章', 'イベント任務「弾薬祭りの完遂」を達成する'],
    ['q_event_bauxite', 'ボーキ祭りの完遂章', 'イベント任務「ボーキ祭りの完遂」を達成する'], ['q_event_superweapon', '超兵器討伐の完遂章', 'イベント任務「超兵器出現の完遂」を達成する'],
  ] as const).map(([id, name, description]): IMedalRule => ({ id, name, description, category: 'quest', value: (r) => (r.medals.includes(id) ? 1 : 0), goal: 1 })),
  // 0.0.54 図鑑と音楽室 (#383 #384 #387): enemies met, ships sunk by kind, the book's ships, the tunes heard.
  ...ladder('encounter', '会敵章', 'battle', [20, 100, 300], (g) => `${g} 種類の敵 (艦・地上兵器) と戦う (図鑑に載る)`, (r) => (r.encountered ?? []).length),
  ...ladder('sink_kinds', '撃沈図鑑章', 'sink', [10, 50, 150], (g) => `${g} 種類の敵艦を沈める`, (r) => Object.values(r.kills ?? {}).filter((n) => n > 0).length),
  ...ladder('ships_known', '艦艇図鑑章', 'special', [100, 300, 600], (g) => `図鑑の艦艇を ${g} 隻載せる (保有か会敵)`, (_r, c) => c.shipsKnown ?? 0),
  ...ladder('music_room', '音楽室章', 'special', [5, 12, TUNES.length], (g) => (g >= TUNES.length ? `すべての曲 (${g} 曲) を聴く` : `${g} 曲を聴く (図鑑の「曲」に載る)`), (r) => (r.tunesHeard ?? []).length),
];

/** How far along a medal is: [value, goal]. */
export function medalProgress(id: string, r: IServiceRecord, ctx: IMedalContext): [number, number] {
  const m = MEDALS.find((x) => x.id === id);
  return m ? [Math.min(m.goal, m.value(r, ctx)), m.goal] : [0, 1];
}

/** Medals now earned that the record doesn't hold yet. */
export function newMedals(r: IServiceRecord, ctx: IMedalContext): IMedal[] {
  return MEDALS.filter((m) => m.category !== 'quest' && !r.medals.includes(m.id) && m.value(r, ctx) >= m.goal).map(({ id, name, description }) => ({ id, name, description }));
}

export function awardMedals(r: IServiceRecord, medals: IMedal[]): IServiceRecord {
  return { ...r, medals: [...r.medals, ...medals.map((m) => m.id).filter((id) => !r.medals.includes(id))] };
}

/** Tolerant parse of a stored record (older saves have none). */
export function parseRecord(raw: unknown): IServiceRecord {
  const r = (raw !== null && typeof raw === 'object' ? raw : {}) as Partial<IServiceRecord>;
  const byMode: Partial<Record<RecordMode, IModeRecord>> = {};
  for (const m of RECORD_MODES) if (r.byMode?.[m]) byMode[m] = parseModeRecord(r.byMode[m]);
  const scenarios: Record<string, IScenarioRecord> = {};
  const side = (v: unknown): Partial<Record<'A' | 'B', number>> => {
    const o = (v !== null && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const out: Partial<Record<'A' | 'B', number>> = {};
    for (const k of ['A', 'B'] as const) if (num(o[k]) > 0) out[k] = num(o[k]);
    return out;
  };
  if (r.scenarios && typeof r.scenarios === 'object') {
    for (const [id, v] of Object.entries(r.scenarios)) {
      if (!v || typeof v !== 'object') continue;
      const best: Partial<Record<'A' | 'B', IScenarioBest>> = {};
      const b = (v.best ?? {}) as Record<string, unknown>;
      for (const f of ['A', 'B'] as const) {
        const x = b[f] as Partial<IScenarioBest> | undefined;
        if (x && typeof x === 'object') best[f] = { victory: x.victory === true, sunk: num(x.sunk), lost: num(x.lost) };
      }
      scenarios[id] = { wins: side(v.wins), losses: side(v.losses), ...(Object.keys(best).length > 0 ? { best } : {}) };
    }
  }
  const c = (r.career !== null && typeof r.career === 'object' ? r.career : {}) as Partial<ICareerStats>;
  const career = emptyCareer();
  for (const k of Object.keys(career) as Array<keyof ICareerStats>) career[k] = num(c[k]);
  return {
    ...parseModeRecord(r),
    medals: Array.isArray(r.medals) ? r.medals.filter((m): m is string => typeof m === 'string') : [],
    byMode,
    scenarios,
    career,
    ...(typeof r.title === 'string' ? { title: r.title } : {}),
    tunesHeard: ids(r.tunesHeard),
    encountered: ids(r.encountered),
    kills: Object.fromEntries(Object.entries(r.kills !== null && typeof r.kills === 'object' ? r.kills : {}).filter(([, v]) => num(v) > 0).map(([k, v]) => [k, num(v)])),
  };
}

/** A list of ids, each once (#383 #384). */
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function parseModeRecord(raw: unknown): IModeRecord {
  const r = (raw !== null && typeof raw === 'object' ? raw : {}) as Partial<IModeRecord>;
  const sunk: Partial<Record<ShipClass, number>> = {};
  for (const c of Object.values(ShipClass)) {
    const v = num((r.sunk as Record<string, unknown> | undefined)?.[c]);
    if (v > 0) sunk[c] = v;
  }
  return {
    sorties: num(r.sorties),
    victories: num(r.victories),
    perfectVictories: num(r.perfectVictories),
    sunk,
    damageDealt: num(r.damageDealt),
    bestDamage: num(r.bestDamage),
    shipsLost: num(r.shipsLost),
  };
}
