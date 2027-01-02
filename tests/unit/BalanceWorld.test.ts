import { describe, expect, it } from 'vitest';
import {
  areaFuels, dangerRows, discoveryCounts, encountersPerHour, fortControls, operationReach, phaseOfRank, seaIncomeShare, seaWinShare,
} from '@/systems/BalanceReview';
import { theatersFor } from '@/systems/CampaignSystem';
import { CURVE_BAND } from '@/systems/DifficultyCurve';
import { ECONOMY } from '@/systems/EconomyModel';
import { FUEL_MAX } from '@/systems/OpenSeaSystem';
import { COUNTER_EVERY, COUNTER_HOURS } from '@/systems/SeaControlSystem';
import { CONTROL_ENEMY, CONTROL_SAFE, EVENT_POINTS, PRESENCE_CAP, presencePoints, regionControl, regionOfArea } from '@/systems/SeaRegionSystem';
import { PLAYABLE_NATIONS } from '@/config/NationInfo';
import { ICampaignData } from '@/types/Campaign';
import { ShipClass } from '@/types/ShipClass';
import campaign from '@/data/campaign.json';

/** The open sea's balance (0.0.65 on, #467). The air and the supply lines of 0.0.75 are #477. */
const DATA = campaign as unknown as ICampaignData;

/** Known to be off their targets, left for #476 to decide: fix the value there, then take it off this list. */
const KNOWN_FAR = [
  'KM a10', 'KM a6', 'KM ar8', 'KM sa1', 'KM sa10', 'KM sa2', 'KM sa3', 'KM sa5', 'KM sa6', 'KM sa7', 'KM sa9',
  'RM sa5', 'RM sa6', 'RN a10', 'RN np5', 'SU ar4', 'SU ar7', 'SU ar8',
];
const KNOWN_STRONG = ['FR dakar', 'FR mers_el_kebir', 'RM punta_stilo', 'RN dakar', 'RN mers_el_kebir', 'RN taranto'];
const KNOWN_STEPS = ['FR 5', 'RM 5', 'RN 5', 'SU 5', 'USN 5'];

describe('燃料と距離', () => {
  it('every area lies within half a tank of one of the navy’s harbours: there and back (0.0.69), but for #476', () => {
    const far = PLAYABLE_NATIONS.flatMap((n) => areaFuels(n)).filter((a) => a.fuel > FUEL_MAX / 2);
    expect(far.map((a) => `${a.nation} ${a.area}`).sort()).toEqual(KNOWN_FAR);
    // Even those can be reached.
    for (const a of far) expect(a.fuel, `${a.nation} ${a.area}`).toBeLessThanOrEqual(FUEL_MAX);
  });

  it('every operation of the chronicle sails past within a tank of a harbour (0.0.76)', () => {
    for (const n of PLAYABLE_NATIONS) for (const o of operationReach(n)) expect(o.fuel, `${n} ${o.id}`).toBeLessThanOrEqual(FUEL_MAX);
  });
});

describe('海の上の敵', () => {
  it('a navy meets an enemy about every other world hour under way: 0.4〜1.0 an hour (0.0.72: 0.62)', () => {
    for (const n of PLAYABLE_NATIONS) {
      const met = encountersPerHour(n);
      expect(met, n).toBeGreaterThanOrEqual(0.4);
      expect(met, n).toBeLessThanOrEqual(1);
    }
  });

  it('the patrols grow with the danger, no step past the curve’s band (×2.5), but for #476', () => {
    const steep: string[] = [];
    for (const n of PLAYABLE_NATIONS) {
      const rows = dangerRows(n);
      for (let i = 1; i < rows.length; i++) {
        const step = rows[i].enemy / rows[i - 1].enemy;
        expect(step, `${n} ${rows[i].danger}`).toBeGreaterThan(0.9);
        if (step > CURVE_BAND.high) steep.push(`${n} ${rows[i].danger}`);
      }
      // 少尉 can sail the home waters; the far seas ask for a 中将 or more.
      expect(rows[1].rank, n).toBeLessThanOrEqual(2);
      expect(rows[9].rank, n).toBeGreaterThanOrEqual(11);
    }
    expect(steep.sort()).toEqual(KNOWN_STEPS);
  });

  it('an operation’s fleet is at most 2.5 times a patrol of its danger (the curve’s band), but for #476', () => {
    const strong = PLAYABLE_NATIONS.flatMap((n) => operationReach(n)).filter((o) => o.strength > CURVE_BAND.high);
    expect(strong.map((o) => `${o.nation} ${o.id}`).sort()).toEqual(KNOWN_STRONG);
  });
});

describe('広い海の収入', () => {
  it('a win at sea adds at most half a battle’s income where the stage’s fleet can win', () => {
    for (const r of dangerRows('IJN').filter((x) => x.rank <= 13)) expect(seaWinShare(phaseOfRank(r.rank), r.danger), `危険度 ${r.danger}`).toBeLessThanOrEqual(0.5);
  });

  it('the seas held bring at most 15% of the hour’s income, more at each stage (0.0.62: 1%, 5%, 10%)', () => {
    const shares = ECONOMY.phases.map(seaIncomeShare);
    for (const s of shares) expect(s).toBeLessThanOrEqual(0.15);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
  });

  it('discoveries: 500〜650 a navy, the first ten or more within 24 sectors of home (0.0.76)', () => {
    for (const n of PLAYABLE_NATIONS) {
      const d = discoveryCounts(n);
      expect(d.all, n).toBeGreaterThanOrEqual(500);
      expect(d.all, n).toBeLessThanOrEqual(650);
      expect(d.near, n).toBeGreaterThanOrEqual(10);
      expect(d.near, n).toBeLessThanOrEqual(40);
    }
  });
});

describe('制海権と任務', () => {
  const input = (nation: string, cleared: string[]) => ({ nation, cleared, lost: [], duties: [], events: [], classOf: () => undefined });

  it('every area won is held, every area not won is the enemy’s sea, for every navy (0.0.74)', () => {
    for (const n of PLAYABLE_NATIONS) {
      const theaters = new Set(theatersFor(DATA, n).map((t) => t.id));
      const areas = DATA.areas.filter((a) => theaters.has(a.theater) && !a.training).map((a) => a.id);
      for (const id of areas) {
        const region = regionOfArea(id)!;
        expect(regionControl(region, input(n, areas), 0), `${n} ${id}`).toBeGreaterThanOrEqual(CONTROL_SAFE);
        expect(regionControl(region, input(n, []), 0), `${n} ${id}`).toBeLessThanOrEqual(CONTROL_ENEMY);
      }
    }
  });

  it('two battleships on duty make up for a battle lost; four destroyers nearly do (0.0.74)', () => {
    const on = (shipIds: string[], cls: ShipClass): number => presencePoints([{ region: 'x', shipIds, mission: 'patrol' }], 'x', () => cls);
    expect(on(['a', 'b'], ShipClass.Battleship)).toBeGreaterThanOrEqual(-EVENT_POINTS.loss);
    expect(on(['a', 'b', 'c', 'd'], ShipClass.Destroyer)).toBeGreaterThanOrEqual(-EVENT_POINTS.loss * 0.9);
  });

  it('a stronghold’s sea is taken in five wins or fewer; Italy and the Soviet Union also need a fleet on duty (ユーザー判断 2027-01-01)', () => {
    for (const f of fortControls(PLAYABLE_NATIONS)) {
      if (f.nation === 'RM' || f.nation === 'SU') {
        expect(f.wins, f.nation).toBeNull();
        expect(f.short, f.nation).toBeLessThanOrEqual(PRESENCE_CAP / 2);
      } else {
        expect(f.wins, f.nation).not.toBeNull();
        expect(f.wins!, f.nation).toBeLessThanOrEqual(5);
      }
    }
  });

  it('a counterattack comes every one to two hours of play and can be met in that time (0.0.62)', () => {
    for (const p of ECONOMY.phases) {
      const every = COUNTER_EVERY / p.battlesPerHour;
      expect(every, p.id).toBeGreaterThanOrEqual(1);
      expect(every, p.id).toBeLessThanOrEqual(2);
      expect(COUNTER_HOURS, p.id).toBeGreaterThan(every);
    }
  });
});
