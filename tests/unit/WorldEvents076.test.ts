import { describe, expect, it } from 'vitest';
import ijn from '@/data/ships/ijn.json';
import usn from '@/data/ships/usn.json';
import km from '@/data/ships/km.json';
import rn from '@/data/ships/rn.json';
import fr from '@/data/ships/fr.json';
import su from '@/data/ships/su.json';
import rm from '@/data/ships/rm.json';
import upgrades from '@/data/upgrades.json';
import {
  AFTER_LOSS_MUL, AFTER_WIN_MUL, allOperations, carryMul, chronicleRows, eventResident, IChronicle, isEventId, operationOfId, operationOn, operationRoute, operationsOf, overturned,
  parseChronicle, settleOperation, winAnniversaryAtSea,
} from '@/systems/ChronicleSystem';
import { allDiscoveries, discoveriesNear, enterTheater, foundCounts, islandPlaces, searchWreck, wreckFind } from '@/systems/DiscoverySystem';
import { ANNIVERSARIES } from '@/systems/SpecialOpsSystem';
import { SECTOR_PX, emptyOpenSea, isSea, parseOpenSea, sectorAt } from '@/systems/OpenSeaSystem';
import { emptySeaControl, withOutpost } from '@/systems/SeaControlSystem';
import { gameDay } from '@/systems/QuestSystem';
import { emptyRecord, newMedals } from '@/systems/RecordSystem';
import { pendingSummary } from '@/systems/PendingSummary';
import { emptyNationProgress } from '@/utils/ProgressStore';
import { meetResponse, residentPos, residentsNear, worldGap } from '@/systems/WorldSim';
import { WORLD_HOUR_MS } from '@/systems/WorldClock';
import { Nation } from '@/types/Nation';
import { IShipData } from '@/types/Ship';
import { IUpgradeData } from '@/types/Modifiers';
import { readdirSync, readFileSync } from 'fs';

const DAY = 86_400_000;
/** No anniversary in the fortnight after it. */
const T0 = Date.UTC(2027, 0, 5, 3);
const begun = (results: IChronicle['results'] = {}): IChronicle => ({ start: gameDay(T0), results });
const SHIPS = [ijn, usn, km, rn, fr, su, rm].flatMap((d) => d.ships as unknown as IShipData[]);
const SCENARIOS = readdirSync('src/data/scenarios').filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`src/data/scenarios/${f}`, 'utf8')) as { id: string; forces: { A: { nation: string }; B: { nation: string } } });
const CATALOG = (Array.isArray(upgrades) ? upgrades : (upgrades as { upgrades: unknown[] }).upgrades) as IUpgradeData[];

describe('0.0.76 史実の年表 (#50 #445 段階 D)', () => {
  it('has operations for every navy, with both sides’ foes, real ships and a way by sea', () => {
    for (const n of Object.values(Nation)) expect(operationsOf(n).length, n).toBeGreaterThanOrEqual(6);
    expect(new Set(allOperations().map((o) => o.id)).size).toBe(allOperations().length);
    for (const o of allOperations()) {
      expect(o.date).toMatch(/^19(39|4[0-5])-(0[1-9]|1[0-2])$/);
      const path = operationRoute(o);
      expect(path.length, `${o.id} route`).toBeGreaterThanOrEqual(2);
      // Straight from point to point, not the long way round a land it cannot cross.
      expect(path.length, `${o.id} route`).toBeLessThanOrEqual(20);
      expect(path.every((s) => isSea(s.c, s.r)), o.id).toBe(true);
      for (const list of Object.values(o.ships ?? {})) for (const id of list ?? []) expect(SHIPS.some((s) => s.id === id), `${o.id} ${id}`).toBe(true);
      if (o.scenario) {
        const sc = SCENARIOS.find((s) => s.id === o.scenario)!;
        const fought = [sc.forces.A.nation, sc.forces.B.nation];
        for (const foe of Object.values(o.foes)) expect(fought, o.id).toContain(foe);
      }
    }
    // Every historical scenario is in the chronicle, and every anniversary has its battle.
    expect(SCENARIOS.filter((s) => !allOperations().some((o) => o.scenario === s.id)).map((s) => s.id)).toEqual([]);
    expect(ANNIVERSARIES.filter((a) => !a.nations.every((n) => allOperations().find((o) => o.id === a.id)?.foes[n])).map((a) => a.id)).toEqual([]);
  });

  it('brings one operation a day in the order fought, then begins again a little harder', () => {
    const ops = operationsOf(Nation.SU);
    const first = operationOn(Nation.SU, begun(), T0)!;
    expect(first.op.id).toBe(ops[0].id);
    expect(operationOn(Nation.SU, begun(), T0 + DAY)!.op.id).toBe(ops[1].id);
    const again = operationOn(Nation.SU, begun(), T0 + ops.length * DAY)!;
    expect(again.op.id).toBe(ops[0].id);
    expect(again.danger).toBe(first.danger + 1);
    expect(operationOn(Nation.SU, begun(), T0 + 1000 * DAY)!.danger).toBeLessThanOrEqual(10);
  });

  it('gives the day to the battle fought on that date, which pays its anniversary once', () => {
    const june5 = Date.UTC(2027, 5, 5, 3);
    const d = operationOn(Nation.IJN, begun(), june5)!;
    expect(d.op.id).toBe('midway');
    const won = winAnniversaryAtSea(undefined, d.anniversary!, june5)!;
    expect(won.anniversaries).toEqual(['2027:midway']);
    expect(winAnniversaryAtSea(won, d.anniversary!, june5)).toBeNull();
    // A navy that wasn't there keeps its own calendar.
    expect(operationOn(Nation.SU, begun(), june5)!.anniversary).toBeUndefined();
  });

  it('carries how the last operation ended into the next', () => {
    const today = gameDay(T0);
    expect(carryMul(begun(), today)).toBe(1);
    expect(carryMul(begun({ [today]: 'won' }), today)).toBe(1);
    expect(carryMul(begun({ [today]: 'won' }), today + 1)).toBe(AFTER_WIN_MUL);
    expect(carryMul(begun({ [today]: 'won', [today + 1]: 'lost' }), today + 4)).toBe(AFTER_LOSS_MUL);
  });

  it('can be fought again the same day after a defeat, but a win stands and counts once', () => {
    const d = operationOn(Nation.IJN, begun(), T0)!;
    const lost = settleOperation(begun(), d.id, false);
    expect(lost).toMatchObject({ first: true, chronicle: { results: { [d.day]: 'lost' } } });
    expect(eventResident(Nation.IJN, lost.chronicle, T0)).not.toBeNull();
    const won = settleOperation(lost.chronicle, d.id, true);
    expect(won).toMatchObject({ first: false, chronicle: { results: { [d.day]: 'won' } } });
    expect(eventResident(Nation.IJN, won.chronicle, T0)).toBeNull();
    expect(settleOperation(won.chronicle, d.id, false).chronicle.results[String(d.day)]).toBe('won');
    // A fight that runs past midnight still settles its own day.
    expect(operationOfId(Nation.IJN, begun(), d.id, T0 + DAY)?.id).toBe(d.id);
    expect(isEventId(d.id)).toBe(true);
  });

  it('sails its route up and down without jumping as the world’s day turns, and never runs', () => {
    const r = eventResident(Nation.IJN, begun(), T0)!;
    let last = residentPos(r, T0);
    for (let t = T0; t < T0 + 30 * WORLD_HOUR_MS; t += WORLD_HOUR_MS / 4) {
      const pos = residentPos(r, t);
      expect(worldGap(pos, last)).toBeLessThan(SECTOR_PX);
      const s = sectorAt(pos.x, pos.y);
      expect(isSea(s.c, s.r)).toBe(true);
      last = pos;
    }
    expect(residentsNear([r], last, T0 + 30 * WORLD_HOUR_MS).length).toBe(1);
    expect(meetResponse('event', 1, 1000)).toBe('chase');
  });

  it('lists the round with what was won, missed and is still to come', () => {
    const today = gameDay(T0);
    const rows = chronicleRows(Nation.KM, { start: today - 2, results: { [today - 2]: 'won' } }, T0);
    expect(rows.slice(0, 4).map((r) => r.state)).toEqual(['won', 'missed', 'today', 'ahead']);
    expect(overturned({ op: operationsOf(Nation.IJN).find((o) => o.id === 'midway')!, foe: Nation.USN })).toBe(true);
  });

  it('reads a broken or missing chronicle as not begun', () => {
    expect(parseChronicle(undefined)).toBeUndefined();
    expect(parseChronicle({ start: 'x' })).toBeUndefined();
    expect(parseChronicle({ start: 5, results: { 5: 'won', x: 'won', 6: 'odd' } })).toEqual({ start: 5, results: { 5: 'won' } });
  });

  it('shows on the home strip once the chronicle has begun, until it is won', () => {
    const p = { ...emptyNationProgress(), nation: Nation.IJN, record: emptyRecord() };
    const has = (c?: IChronicle): boolean => pendingSummary({ ...p, ...(c ? { chronicle: c } : {}) }, T0, 0).some((i) => i.id === 'chronicle');
    expect(has()).toBe(false);
    expect(has(begun())).toBe(true);
    expect(has(begun({ [gameDay(T0)]: 'won' }))).toBe(false);
  });
});

describe('0.0.76 発見', () => {
  it('scatters finds of every kind over the sea, clear of the land and of each other’s ids', () => {
    for (const n of Object.values(Nation)) {
      const all = allDiscoveries(n);
      expect(all.length).toBeGreaterThan(200);
      expect(new Set(all.map((d) => d.id)).size).toBe(all.length);
      expect(all.every((d) => isSea(d.c, d.r))).toBe(true);
      const counts = foundCounts(all.map((d) => d.id));
      expect(counts.wreck).toBeGreaterThan(counts.island);
      expect(counts.island).toBeGreaterThan(counts.castaway);
      expect(counts.castaway).toBeGreaterThan(10);
    }
  });

  it('is found as the fleet comes within sight, once', () => {
    const d = allDiscoveries(Nation.IJN)[20];
    expect(discoveriesNear(Nation.IJN, { c: d.c + 1, r: d.r }, []).map((x) => x.id)).toContain(d.id);
    expect(discoveriesNear(Nation.IJN, { c: d.c + 4, r: d.r }, []).map((x) => x.id)).not.toContain(d.id);
    expect(discoveriesNear(Nation.IJN, d, [d.id])).toEqual([]);
  });

  it('gives a wreck’s plans or part, and only parts once every plan is complete', () => {
    const wrecks = allDiscoveries(Nation.IJN).filter((d) => d.kind === 'wreck');
    const p = { nation: Nation.IJN, equipment: {} as Record<string, number>, foreignFragments: {} as Record<string, number> };
    let plans = 0;
    let parts = 0;
    for (const d of wrecks) {
      const got = searchWreck(p, d, SHIPS, CATALOG);
      if (got.plan) plans++;
      if (got.part) parts++;
      expect(got.plan || got.part).toBe(true);
    }
    expect(plans).toBeGreaterThan(0);
    expect(parts).toBeGreaterThan(0);
    const full = Object.fromEntries(SHIPS.map((s) => [s.id, 99]));
    expect(wrecks.every((d) => 'part' in (wreckFind(d, Nation.IJN, SHIPS, full, CATALOG) ?? {}))).toBe(true);
  });

  it('makes an island an oil field or a mine, and keeps the finds and the theaters in the save', () => {
    const isle = allDiscoveries(Nation.RN).find((d) => d.kind === 'island')!;
    expect(islandPlaces(Nation.RN, [isle.id, 'wreck:1.1'])).toMatchObject([{ id: isle.id, c: isle.c, r: isle.r }]);
    const sea = enterTheater(emptyOpenSea(), isle);
    expect(sea.theaters).toHaveLength(1);
    expect(enterTheater(sea, isle)).toBe(sea);
    const back = parseOpenSea({ ...sea, found: [isle.id, isle.id, 3] });
    expect(back.found).toEqual([isle.id]);
    expect(back.theaters).toEqual(sea.theaters);
    expect(parseOpenSea({}).found).toBeUndefined();
  });
});

it('0.0.76 要塞: a forward base is placed once', () => {
  const sea = withOutpost(emptySeaControl(), 'fort:IJN');
  expect(sea.outposts).toEqual(['fort:IJN']);
  expect(withOutpost(sea, 'fort:IJN')).toBe(sea);
});

it('0.0.76 勲章', () => {
  const ids = newMedals(emptyRecord(), { clearedTheaters: [], discoveries: 1, theatersEntered: 3, totals: { chronicleDone: 1, chronicleOverturn: 1 } }).map((m) => m.id);
  expect(ids).toEqual(expect.arrayContaining(['chronicle', 'sea_overturn', 'discovery', 'world_tour']));
});
