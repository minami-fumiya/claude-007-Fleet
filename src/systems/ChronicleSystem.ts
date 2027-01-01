/**
 * 史実の年表 (#50 #445, 0.0.76 段階 D, pure): the war's operations of 1939〜1945 as they come up for a navy.
 *
 * A navy's chronicle starts the day it first puts to sea and moves on by one operation each game day (JST), in the
 * order they were fought; past the last one it begins again, a little harder. On the day, the enemy's fleet of that
 * operation really sails its route on the world's sea, up and down, and can be met and fought there. How it ended is
 * kept: a win makes the next operation's enemy weaker, a defeat makes it stronger. On an anniversary (記念日) the
 * day's battle takes the operation's place, so the daily historical battle and the anniversaries are one calendar.
 */
import chronicleJson from '@/data/chronicle.json';
import { gameDay } from '@/systems/QuestSystem';
import { ISectorRef, findRoute, seaSectorAt, theaterOf } from '@/systems/OpenSeaSystem';
import { anniversariesOn, anniversaryKey, emptySpecialOps, IAnniversary, ISpecialOps } from '@/systems/SpecialOpsSystem';
import type { IResident } from '@/systems/WorldSim';
import { MAX_DANGER } from '@/systems/WorldSystem';
import { Nation } from '@/types/Nation';

export interface IOperation {
  id: string;
  /** "1942-06" */
  date: string;
  name: string;
  /** Who each navy that fought it meets there */
  foes: Partial<Record<Nation, Nation>>;
  /** The enemy's way: longitude and latitude, end to end */
  route: Array<[number, number]>;
  /** Who won the real one */
  winner: Nation | 'draw';
  text: string;
  /** The historical scenario whose fleets sail it */
  scenario?: string;
  /** A navy's fleet there when no scenario holds it (a ship listed twice stands for her sisters) */
  ships?: Partial<Record<Nation, string[]>>;
}

export type OperationResult = 'won' | 'lost';

/** Kept in the save (openSea.chronicle). */
export interface IChronicle {
  /** The game day the navy's chronicle began */
  start: number;
  /** How each day's operation ended, by game day */
  results: Record<string, OperationResult>;
}

/** One day of a navy's chronicle. */
export interface IChronicleDay {
  op: IOperation;
  day: number;
  /** `event:<day>:<operation>` — the id of its fleet at sea */
  id: string;
  foe: Nation;
  danger: number;
  /** Times round the chronicle before this one */
  round: number;
  /** 記念日: the day's own battle took the operation's place */
  anniversary?: IAnniversary;
}

const OPERATIONS = (chronicleJson as unknown as { operations: IOperation[] }).operations;

/** The danger of an operation's fleet by its year: the war grows harder. */
export const YEAR_DANGER: Readonly<Record<string, number>> = { '1939': 3, '1940': 4, '1941': 5, '1942': 6, '1943': 7, '1944': 8, '1945': 9 };
/** The next operation's enemy after a win, and after a defeat. */
export const AFTER_WIN_MUL = 0.9;
export const AFTER_LOSS_MUL = 1.1;
/** Sectors a world hour its fleet sails. */
export const EVENT_SPEED = 2;
/** Days of results kept. */
export const RESULTS_KEPT = 60;

export function allOperations(): readonly IOperation[] {
  return OPERATIONS;
}

/** The operations a navy fought, oldest first. */
export function operationsOf(nation: Nation): IOperation[] {
  return OPERATIONS.filter((o) => o.foes[nation]).sort((a, b) => a.date.localeCompare(b.date));
}

/** 「1942 年 6 月」 */
export function operationDate(op: Pick<IOperation, 'date'>): string {
  const [y, m] = op.date.split('-').map(Number);
  return `${y} 年 ${m} 月`;
}

/** The chronicle as saved, or one that begins today. */
export function chronicleOf(saved: IChronicle | undefined, now: number): IChronicle {
  return saved ?? { start: gameDay(now), results: {} };
}

/** The operation a game day brings a navy (null for a navy with none). `now` is any time of that day. */
export function operationOn(nation: Nation, chronicle: IChronicle, now: number): IChronicleDay | null {
  const ops = operationsOf(nation);
  if (ops.length === 0) return null;
  const day = gameDay(now);
  const k = Math.max(0, day - chronicle.start);
  const round = Math.floor(k / ops.length);
  // 記念日: the battle fought on this very date comes instead.
  const anniversary = anniversariesOn(now).find((a) => ops.some((o) => o.id === a.id));
  const op = (anniversary && ops.find((o) => o.id === anniversary.id)) ?? ops[k % ops.length];
  return {
    op, day, round, id: `event:${day}:${op.id}`, foe: op.foes[nation] as Nation,
    danger: Math.min(MAX_DANGER, (YEAR_DANGER[op.date.slice(0, 4)] ?? 6) + round), ...(anniversary ? { anniversary } : {}),
  };
}

export function isEventId(id: string): boolean {
  return id.startsWith('event:');
}

/** The operation an event id names, also just past the midnight that ends its day. */
export function operationOfId(nation: Nation, chronicle: IChronicle, id: string, now: number): IChronicleDay | null {
  return [now, now - 86_400_000].map((t) => operationOn(nation, chronicle, t)).find((d) => d?.id === id) ?? null;
}

/** How the last operation fought before `day` ended. */
export function lastResult(chronicle: IChronicle, day: number): OperationResult | null {
  const days = Object.keys(chronicle.results).map(Number).filter((d) => d < day);
  return days.length > 0 ? chronicle.results[String(Math.max(...days))] : null;
}

/** 結果が次の出来事に効く: the enemy's strength that day for how the last one ended. */
export function carryMul(chronicle: IChronicle, day: number): number {
  const last = lastResult(chronicle, day);
  return last === 'won' ? AFTER_WIN_MUL : last === 'lost' ? AFTER_LOSS_MUL : 1;
}

/**
 * The operation of an event id fought to its end. A win stands; a defeat can still be made good the same day.
 * `first` is true the first time the day's operation is brought to an end, either way.
 */
export function settleOperation(chronicle: IChronicle, eventId: string, victory: boolean): { chronicle: IChronicle; first: boolean } {
  const day = eventId.split(':')[1];
  const before = chronicle.results[day];
  if (before === 'won') return { chronicle, first: false };
  const all = { ...chronicle.results, [day]: victory ? 'won' as const : 'lost' as const };
  const kept = Object.entries(all).sort((a, b) => Number(a[0]) - Number(b[0])).slice(-RESULTS_KEPT);
  return { chronicle: { ...chronicle, results: Object.fromEntries(kept) }, first: before === undefined };
}

/** Whether a win overturned history (the real battle went to the other side). */
export function overturned(d: Pick<IChronicleDay, 'op' | 'foe'>): boolean {
  return d.op.winner === d.foe;
}

/** 記念日: the day's battle won at sea, marked once a year as the scenario's win is (null when already won). */
export function winAnniversaryAtSea(ops: ISpecialOps | undefined, a: IAnniversary, now: number): ISpecialOps | null {
  const base = ops ?? emptySpecialOps();
  const key = anniversaryKey(a, now);
  return base.anniversaries.includes(key) ? null : { ...base, anniversaries: [...base.anniversaries, key] };
}

const routes = new Map<string, ISectorRef[]>();

/** An operation's way over the sea, sector by sector. */
export function operationRoute(op: IOperation): ISectorRef[] {
  const hit = routes.get(op.id);
  if (hit) return hit;
  const points = op.route.map(([lon, lat]) => seaSectorAt(lon, lat)).filter((s): s is ISectorRef => s !== null);
  const out: ISectorRef[] = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) out.push(...(findRoute(points[i - 1], points[i]) ?? []).slice(1));
  routes.set(op.id, out);
  return out;
}

/** The day's enemy fleet as a resident of the sea; null once it is beaten. */
export function eventResident(nation: Nation, chronicle: IChronicle, now: number): IResident | null {
  const d = operationOn(nation, chronicle, now);
  if (!d || chronicle.results[String(d.day)] === 'won') return null;
  const path = operationRoute(d.op);
  if (path.length === 0) return null;
  return { id: d.id, kind: 'event', theater: theaterOf(path[0].c, path[0].r) ?? 'pacific', danger: d.danger, path, speed: EVENT_SPEED, phase: 0 };
}

/** One line of the 年表: an operation of this round, the game day it falls on, and how it went. */
export interface IChronicleRow {
  op: IOperation;
  day: number;
  state: OperationResult | 'today' | 'missed' | 'ahead';
}

/** This round of a navy's chronicle, in order (an anniversary's battle shows on its own day's row). */
export function chronicleRows(nation: Nation, chronicle: IChronicle, now: number): IChronicleRow[] {
  const ops = operationsOf(nation);
  if (ops.length === 0) return [];
  const today = gameDay(now);
  const first = chronicle.start + Math.floor(Math.max(0, today - chronicle.start) / ops.length) * ops.length;
  return ops.map((op, i) => {
    const day = first + i;
    return { op, day, state: chronicle.results[String(day)] ?? (day === today ? 'today' : day < today ? 'missed' : 'ahead') };
  });
}

/** Read from a save: anything broken is dropped; missing means the chronicle has not begun. */
export function parseChronicle(raw: unknown): IChronicle | undefined {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!o || typeof o.start !== 'number' || !Number.isFinite(o.start)) return undefined;
  const list = o.results && typeof o.results === 'object' ? Object.entries(o.results as Record<string, unknown>) : [];
  const results = Object.fromEntries(list.filter((e): e is [string, OperationResult] => /^\d+$/.test(e[0]) && (e[1] === 'won' || e[1] === 'lost')));
  return { start: Math.floor(o.start), results };
}
