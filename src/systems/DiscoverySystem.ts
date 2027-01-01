/**
 * 発見 (#445, 0.0.76 段階 D, pure): what lies out on the world's sea to be found — sunken ships (their plans or a part),
 * uncharted islands (an oil field or a mine from then on) and captains adrift. The sea is cut into blocks of BLOCK
 * sectors with at most one find in each, drawn by a fixed seed for the navy, so nothing but what was found is saved.
 * A find is made when the fleet comes as near as it explores, so the more of the sea is explored the more turn up.
 */
import {
  EXPLORE_RADIUS, IOpenSeaProgress, ISectorRef, WORLD_MAP, areaAt, colGap, inRows, isSea, theaterOf, wrapCol,
} from '@/systems/OpenSeaSystem';
import { FOREIGN_OFFERS, fragmentNeed, fragmentNote, fragmentsOf } from '@/systems/ForeignShipSystem';
import { dropTable } from '@/systems/DropSystem';
import { addStock } from '@/systems/EquipmentSystem';
import type { ISeaPlace } from '@/systems/SeaPlaceSystem';
import { IUpgradeData } from '@/types/Modifiers';
import { Nation } from '@/types/Nation';
import { IShipData } from '@/types/Ship';
import { ShipClass } from '@/types/ShipClass';

export type DiscoveryKind = 'wreck' | 'island' | 'castaway';

export interface IDiscovery extends ISectorRef {
  /** `<kind>:<c>.<r>` */
  id: string;
  kind: DiscoveryKind;
  /** The draw the find's own choices are made with */
  seed: number;
}

/** A block of this many sectors a side holds at most one find. */
export const BLOCK = 8;
/** The share of finds of each kind (the rest are wrecks). */
export const ISLAND_SHARE = 0.3;
export const CASTAWAY_SHARE = 0.12;
/** No find within this many sectors of a harbour or a place already on the chart. */
const CLEAR = 2;

export const DISCOVERY_JA: Record<DiscoveryKind, string> = { wreck: '沈没船', island: '未知の島', castaway: '遭難した艦長' };

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

const TAKEN = [...Object.values(WORLD_MAP.bases), ...Object.values(WORLD_MAP.places ?? {}), ...Object.values(WORLD_MAP.homePorts)];

function free(c: number, r: number): boolean {
  return inRows(r) && isSea(c, r) && theaterOf(c, r) !== null && !areaAt({ c, r })
    && !TAKEN.some((p) => colGap(p.c, c) <= CLEAR && Math.abs(p.r - r) <= CLEAR);
}

const cache = new Map<string, IDiscovery | null>();

/** The find of a block, if it has one. */
function inBlock(nation: string, bc: number, br: number): IDiscovery | null {
  const key = `${nation}:${bc}:${br}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out: IDiscovery | null = null;
  for (let i = 0; i < 6 && !out; i++) {
    const h = hash(`${key}:${i}`);
    const c = bc * BLOCK + (h % BLOCK);
    const r = br * BLOCK + ((h >>> 8) % BLOCK);
    if (!free(c, r)) continue;
    const seed = hash(`${key}:kind`);
    const roll = (seed % 1000) / 1000;
    const kind: DiscoveryKind = roll < CASTAWAY_SHARE ? 'castaway' : roll < CASTAWAY_SHARE + ISLAND_SHARE ? 'island' : 'wreck';
    out = { id: `${kind}:${c}.${r}`, kind, c, r, seed: seed >>> 10 };
  }
  cache.set(key, out);
  return out;
}

/** Every find a navy's world holds. */
export function allDiscoveries(nation: string): IDiscovery[] {
  const out: IDiscovery[] = [];
  for (let br = 0; br < WORLD_MAP.rows / BLOCK; br++) {
    for (let bc = 0; bc < WORLD_MAP.cols / BLOCK; bc++) {
      const d = inBlock(nation, bc, br);
      if (d) out.push(d);
    }
  }
  return out;
}

/** The finds not made yet within the fleet's sight of `at`. */
export function discoveriesNear(nation: string, at: ISectorRef, found: readonly string[], radius = EXPLORE_RADIUS): IDiscovery[] {
  const out: IDiscovery[] = [];
  const seen = new Set<IDiscovery>();
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dc = -radius; dc <= radius; dc++) {
      const r = at.r + dr;
      if (!inRows(r)) continue;
      const d = inBlock(nation, Math.floor(wrapCol(at.c + dc) / BLOCK), Math.floor(r / BLOCK));
      if (!d || seen.has(d)) continue;
      seen.add(d);
      if (!found.includes(d.id) && colGap(d.c, at.c) <= radius && Math.abs(d.r - at.r) <= radius) out.push(d);
    }
  }
  return out;
}

/** How many of each kind a list of finds holds. */
export function foundCounts(found: readonly string[] | undefined): Record<DiscoveryKind, number> {
  const out: Record<DiscoveryKind, number> = { wreck: 0, island: 0, castaway: 0 };
  for (const id of found ?? []) {
    const k = id.split(':')[0];
    if (k in out) out[k as DiscoveryKind]++;
  }
  return out;
}

/** 未知の島: an island found is a place of the navy's from then on (an oil field or a mine, as the others). */
export function islandPlaces(nation: string, found: readonly string[] | undefined): ISeaPlace[] {
  return (found ?? []).flatMap((id): ISeaPlace[] => {
    const m = /^island:(\d+)\.(\d+)$/.exec(id);
    if (!m) return [];
    const at = { c: Number(m[1]), r: Number(m[2]) };
    const kind = hash(id) % 2 === 0 ? 'oil' as const : 'mine' as const;
    return [{ id, kind, nation, name: kind === 'oil' ? '未知の島 (油田)' : '未知の島 (鉱山)', ...at }];
  });
}

/** What a wreck holds: a fragment of another navy's plans (one still wanted), or a part when none is or by the draw. */
export function wreckFind(
  d: IDiscovery, nation: Nation, all: readonly IShipData[], fragments: Readonly<Record<string, number>> | undefined, catalog: readonly IUpgradeData[],
): { plan: IShipData } | { part: IUpgradeData } | null {
  const wanted = (Object.entries(FOREIGN_OFFERS) as Array<[Nation, string[]]>)
    .filter(([from]) => from !== nation)
    .flatMap(([from, ids]) => ids.flatMap((id) => all.filter((s) => s.id === id && s.nation === from)))
    .filter((s) => fragmentsOf(fragments, s) < fragmentNeed(s));
  const classes = [ShipClass.Destroyer, ShipClass.Cruiser, ShipClass.Battleship, ShipClass.Carrier, ShipClass.Submarine];
  const foes = Object.values(Nation).filter((n) => n !== nation);
  const parts = dropTable(catalog, { shipClass: classes[d.seed % classes.length], nation: foes[(d.seed >>> 3) % foes.length] });
  if (wanted.length > 0 && (d.seed % 3 !== 0 || parts.length === 0)) return { plan: wanted[(d.seed >>> 2) % wanted.length] };
  return parts.length > 0 ? { part: parts[(d.seed >>> 4) % parts.length] } : null;
}

/** A wreck searched: what it held goes to the navy, with the line that says so. */
export function searchWreck<T extends { nation: Nation; equipment: Record<string, number>; foreignFragments: Record<string, number> }>(
  p: T, d: IDiscovery, all: readonly IShipData[], catalog: readonly IUpgradeData[],
): { progress: T; note: string; plan: boolean; part: boolean } {
  const find = wreckFind(d, p.nation, all, p.foreignFragments, catalog);
  if (!find) return { progress: p, note: '中には何も残っていませんでした', plan: false, part: false };
  if ('plan' in find) {
    const before = fragmentsOf(p.foreignFragments, find.plan);
    return { progress: { ...p, foreignFragments: { ...p.foreignFragments, [find.plan.id]: before + 1 } }, note: fragmentNote(find.plan, before, before + 1), plan: true, part: false };
  }
  return { progress: { ...p, equipment: addStock(p.equipment, find.part.id, 1) }, note: `${find.part.name}を引き揚げました (改装で付けられます)`, plan: false, part: true };
}

/** 世界一周: the theater of a sector added to those entered (the same record when it is not new). */
export function enterTheater(openSea: IOpenSeaProgress, at: ISectorRef): IOpenSeaProgress {
  const t = theaterOf(at.c, at.r);
  if (!t || (openSea.theaters ?? []).includes(t)) return openSea;
  return { ...openSea, theaters: [...(openSea.theaters ?? []), t] };
}
