import { describe, expect, it } from 'vitest';
import {
  areaRatios, battlesForLevel, eventBoards, expeditionPerShipHour, gradeStrengths, rankFleet, rankHours, worthOf,
} from '@/systems/BalanceReview';
import { BASE_WORKS, FORWARD_WORKS } from '@/systems/BaseSystem';
import { fleetPower } from '@/systems/DifficultyCurve';
import { ECONOMY, hourBudget } from '@/systems/EconomyModel';
import { EXPEDITIONS } from '@/systems/ExpeditionSystem';
import { COMMON_FACILITIES, FacilityId, facilityCost, facilityMinutes, FORWARD_FACILITIES, UNIQUE_MAX_LEVEL } from '@/systems/FacilitySystem';
import { costCap, fleetCost } from '@/systems/FleetCost';
import { RANKS } from '@/systems/RankSystem';
import { RESOURCE_KEYS } from '@/systems/ResourceSystem';
import { PLAYABLE_NATIONS } from '@/config/NationInfo';
import { ShipClass } from '@/types/ShipClass';

/**
 * The balance review's targets the older tests did not hold (#467). Where each comes from is written beside it; how to
 * read a failure: docs/specs/systems/balance-review.md. A value off its target is an issue, never a looser target.
 */
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const RATIOS = PLAYABLE_NATIONS.flatMap((n) => areaRatios(n));

describe('艦の強さ: 格の順', () => {
  it('a higher grade (格) of a class is the stronger: its median ship beats the grade below', () => {
    const rows = gradeStrengths();
    for (const cls of Object.values(ShipClass)) {
      const own = rows.filter((r) => r.shipClass === cls);
      expect(own.length, cls).toBeGreaterThan(0);
      for (let i = 1; i < own.length; i++) expect(own[i].strength, `${cls} 格 ${own[i].grade} vs ${own[i - 1].grade}`).toBeGreaterThan(own[i - 1].strength);
    }
  });
});

describe('作戦の難しさ: 敵と推奨階級の艦隊の比', () => {
  it('the recommended fleet keeps the rank’s slots and cost cap, and never shrinks with the rank', () => {
    for (const n of PLAYABLE_NATIONS) {
      let last = 0;
      for (const r of RANKS.slice(1)) {
        const fleet = rankFleet(n, r.index);
        expect(fleet.length, `${n} ${r.name}`).toBeGreaterThan(0);
        expect(fleet.length).toBeLessThanOrEqual(r.slots);
        expect(fleetCost(fleet)).toBeLessThanOrEqual(costCap(r.index));
        expect(fleetPower(fleet), `${n} ${r.name}`).toBeGreaterThanOrEqual(last * 0.95);
        last = fleetPower(fleet);
      }
    }
  });

  it('no enemy is past 3.2× the recommended plain fleet (0.0.69: the simulator won every area up to 3.16×)', () => {
    for (const r of RATIOS) expect(r.ratio, `${r.nation} ${r.area}`).toBeLessThanOrEqual(3.2);
  });

  it('up to 准佐 no enemy is stronger than the fleet (before remodels and research), and from 准将 on none below 0.7×', () => {
    for (const r of RATIOS.filter((x) => x.rank <= 5)) expect(r.ratio, `${r.nation} ${r.area}`).toBeLessThanOrEqual(1);
    for (const r of RATIOS.filter((x) => x.rank >= 9)) expect(r.ratio, `${r.nation} ${r.area}`).toBeGreaterThanOrEqual(0.7);
  });

  it('the late seas are harder than the middle ones, those than the early ones, for every navy', () => {
    for (const n of PLAYABLE_NATIONS) {
      const of = (lo: number, hi: number): number => median(RATIOS.filter((r) => r.nation === n && r.rank >= lo && r.rank <= hi).map((r) => r.ratio));
      expect(of(4, 7), n).toBeGreaterThan(of(1, 3));
      expect(of(8, 13), n).toBeGreaterThan(of(4, 7));
    }
  });
});

describe('時間: 施設と基地の工事', () => {
  it('no work takes over an hour, a level never less than the one below it (#359: 10〜50 minutes for the ports)', () => {
    const levels: Array<[FacilityId, number]> = [...COMMON_FACILITIES, ...FORWARD_FACILITIES].map((f) => [f.id, f.maxLevel]);
    for (const [id, max] of [...levels, ['unique', UNIQUE_MAX_LEVEL] as [FacilityId, number]]) {
      for (let lv = 1; lv <= max; lv++) {
        expect(facilityMinutes(id, lv), `${id} Lv${lv}`).toBeLessThanOrEqual(60);
        if (lv > 1) expect(facilityMinutes(id, lv), `${id} Lv${lv}`).toBeGreaterThanOrEqual(facilityMinutes(id, lv - 1));
      }
    }
    for (const works of [BASE_WORKS, FORWARD_WORKS]) works.forEach((w, i) => {
      expect(w.minutes).toBeLessThanOrEqual(60);
      if (i > 0) expect(w.minutes).toBeGreaterThan(works[i - 1].minutes);
    });
  });

  it('the dearest facility level costs at most two hours of the middle game’s surplus', () => {
    const net = hourBudget(ECONOMY.phases[1]).net;
    for (const f of [...COMMON_FACILITIES, ...FORWARD_FACILITIES, { id: 'unique' as FacilityId, maxLevel: UNIQUE_MAX_LEVEL }]) {
      const cost = facilityCost(f.id, f.maxLevel);
      for (const k of RESOURCE_KEYS) expect(cost[k], `${f.id} ${k}`).toBeLessThanOrEqual(net[k] * 2);
    }
  });
});

describe('育成と昇進の速さ', () => {
  it('no promotion takes over twelve hours, and the last is the longest (0.0.69: 12 hours for 大将 was too long)', () => {
    for (const n of PLAYABLE_NATIONS) {
      const rows = rankHours(n);
      for (const r of rows) expect(r.hours, `${n} ${r.name}: ${r.heaviest}`).toBeLessThan(12);
      expect(Math.max(...rows.map((r) => r.hours)), n).toBe(rows[rows.length - 1].hours);
    }
  });

  it('promotions slow down stage by stage: 中尉まで, 中佐まで, 元帥まで', () => {
    for (const n of PLAYABLE_NATIONS) {
      const most = (lo: number, hi: number): number => Math.max(...rankHours(n).filter((r) => r.rank >= lo && r.rank <= hi).map((r) => r.hours));
      expect(most(2, 3), n).toBeLessThanOrEqual(1.5);
      expect(most(4, 7), n).toBeLessThanOrEqual(4);
      expect(most(8, 13), n).toBeGreaterThan(most(4, 7));
    }
  });

  it('a captain reaches Lv10 in about 15 battles and Lv20 in about 60 (0.0.49: 17 and 70 at three sinkings each)', () => {
    expect(battlesForLevel(10)).toBeGreaterThan(8);
    expect(battlesForLevel(10)).toBeLessThan(25);
    expect(battlesForLevel(20)).toBeGreaterThan(40);
    expect(battlesForLevel(20)).toBeLessThan(90);
  });
});

describe('報酬: 遠征とイベント', () => {
  it('an expedition pays 300〜700 an hour whatever its length, and never more than a tenth of an hour’s battles', () => {
    const battle = worthOf(hourBudget(ECONOMY.phases[0]).income.battle);
    for (const e of EXPEDITIONS) {
      const perHour = expeditionPerShipHour(e) * e.ships;
      expect(perHour, e.id).toBeGreaterThanOrEqual(300);
      expect(perHour, e.id).toBeLessThanOrEqual(700);
      expect(perHour, e.id).toBeLessThanOrEqual(battle / 10);
    }
  });

  it('all ten quests of an event pay less than 70% of an hour’s battles, the richest kind at most three times the poorest', () => {
    const boards = eventBoards();
    const battle = worthOf(hourBudget(ECONOMY.phases[0]).income.battle);
    for (const b of boards) expect(b.worth, b.kind).toBeLessThan(battle * 0.7);
    expect(Math.max(...boards.map((b) => b.worth))).toBeLessThanOrEqual(3 * Math.min(...boards.map((b) => b.worth)));
  });
});
