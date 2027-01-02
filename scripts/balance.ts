/**
 * `npm run balance` (#223 #467): the figures of a release's balance review, as Markdown for docs/balance/<version>.md.
 * The targets themselves are unit tests (`npm run test:balance`). `npm run balance -- --write` also saves the tables to
 * docs/balance/tables.md, so `git diff` shows what the release changed. How to: docs/specs/systems/balance-review.md.
 */
import { writeFileSync } from 'node:fs';
import ijn from '@/data/ships/ijn.json';
import { bauxiteCarriersPerHour, ECONOMY, hourBudget, steelBuildsPerHour, steelToFuel } from '@/systems/EconomyModel';
import { RESOURCE_KEYS, RESOURCE_LABEL } from '@/systems/ResourceSystem';
import { buildCost, buildTimeMs, shipGrade } from '@/systems/ShipyardSystem';
import { repairCost, repairTimeMs, SUNK_HP_FRACTION } from '@/systems/DockSystem';
import { LEDGER_LABEL, LedgerCategory } from '@/systems/LedgerSystem';
import {
  areaFuels, areaRatios, battlesForLevel, dangerRows, discoveryCounts, encountersPerHour, eventBoards, expeditionPerShipHour, fortControls, gradeStrengths, operationReach,
  rankHours, seaIncomeShare, worthOf,
} from '@/systems/BalanceReview';
import { EXPEDITIONS } from '@/systems/ExpeditionSystem';
import { EVENT_NAME, EventKind } from '@/systems/EventSystem';
import { COMMON_FACILITIES, facilityCost, FacilityId, facilityMinutes, FORWARD_FACILITIES, UNIQUE_MAX_LEVEL } from '@/systems/FacilitySystem';
import { RANKS } from '@/systems/RankSystem';
import { NATION_INFO, PLAYABLE_NATIONS } from '@/config/NationInfo';
import { ShipClass } from '@/types/ShipClass';
import { IResources } from '@/types/Progression';
import { IShipData } from '@/types/Ship';

const fmt = (r: IResources): string => RESOURCE_KEYS.map((k) => r[k].toLocaleString('en-US')).join(' / ');
const label = (k: string): string => LEDGER_LABEL[k as LedgerCategory] ?? k;
const out: string[] = [];

out.push('## 資源の収支 (1 時間, 燃 / 弾 / 鋼 / ボ)', '');
for (const p of ECONOMY.phases) {
  const b = hourBudget(p);
  out.push(`### ${p.label}`, '', '| 内訳 | 燃 / 弾 / 鋼 / ボ |', '|---|---|');
  for (const [k, v] of Object.entries(b.income)) out.push(`| + ${label(k)} | ${fmt(v)} |`);
  for (const [k, v] of Object.entries(b.spending)) out.push(`| − ${label(k)} | ${fmt(v)} |`);
  out.push(`| **収入** | ${fmt(b.totalIn)} |`, `| **支出** | ${fmt(b.totalOut)} |`, `| **差し引き** | ${fmt(b.net)} |`, '');
  const ratio = RESOURCE_KEYS.map((k) => `${RESOURCE_LABEL[k]} ${b.totalOut[k] > 0 ? (b.totalIn[k] / b.totalOut[k]).toFixed(2) : '—'}`).join('・');
  const builds = RESOURCE_KEYS.filter((k) => b.buildCost[k] > 0).map((k) => `${RESOURCE_LABEL[k]} ${(b.net[k] / b.buildCost[k]).toFixed(1)}`).join('・');
  out.push(`- 収入 ÷ 支出: ${ratio}`, `- 余りで建造できる ${p.build} (資源ごと): ${builds} (鋼材 ${steelBuildsPerHour(b).toFixed(1)} 隻)`);
  if (p.carrier) out.push(`- 余りのボーキで建造できる ${p.carrier}: ${bauxiteCarriersPerHour(b).toFixed(1)} 隻`);
  if (p.baseBuildMul) out.push(`- 軍港の割引: 建造費 ×${p.baseBuildMul}`);
  out.push(`- ゴールド: ${b.gold} G`, '');
}
out.push(`ショップの交換: 余った鋼材 1,000 を売ると、燃料 (大) の値段で燃料 ${steelToFuel()} になる。`, '');

out.push('## 建造と入渠 (日本艦)', '', '| 艦 | 格 | 建造 (分) | 建造費 燃/弾/鋼/ボ | 大破からの入渠 (分) | 入渠の鋼材 |', '|---|---|---|---|---|---|');
for (const s of (ijn.ships as IShipData[]).filter((x) => !x.fictional && !x.sisterOf)) {
  const name = s.name.replace(/\s*\(.*\)\s*$/, '');
  const repair = repairTimeMs(s.hp, SUNK_HP_FRACTION, 1, s.shipClass) / 60_000;
  out.push(`| ${name} | ${shipGrade(s)} | ${(buildTimeMs(s) / 60_000).toFixed(1)} | ${fmt(buildCost(s)).replace(/ \/ /g, '/')} | ${repair.toFixed(1)} | ${repairCost(s.hp, SUNK_HP_FRACTION).steel} |`);
}

out.push('');

const ja = (n: string): string => NATION_INFO[n as keyof typeof NATION_INFO].jaShort;
const num = (v: number): string => Math.round(v).toLocaleString('en-US');
const table = (title: string, head: string[], rows: Array<Array<string | number>>): void => {
  out.push(`## ${title}`, '', `| ${head.join(' | ')} |`, `|${'---|'.repeat(head.length)}`, ...rows.map((r) => `| ${r.join(' | ')} |`), '');
};

const CLASS_JA: Record<ShipClass, string> = { [ShipClass.Battleship]: '戦艦', [ShipClass.Carrier]: '空母', [ShipClass.Cruiser]: '巡洋艦', [ShipClass.Destroyer]: '駆逐艦', [ShipClass.Submarine]: '潜水艦' };
table('艦の強さ (格ごとの中央値)', ['艦種', '格', '隻数', '強さ'], gradeStrengths().map((g) => [CLASS_JA[g.shipClass], g.grade, g.ships, num(g.strength)]));
out.push('強さは艦種の中だけで比べる (耐久 × 火力、空母は耐久と搭載数)。', '');

table('作戦の難しさ (敵 ÷ 推奨階級の素の艦隊、幅)', ['国', ...RANKS.slice(1).map((r) => r.name)], PLAYABLE_NATIONS.map((n) => {
  const ratios = areaRatios(n);
  return [ja(n), ...RANKS.slice(1).map((r) => {
    const own = ratios.filter((x) => x.rank === r.index).map((x) => x.ratio);
    if (own.length === 0) return '—';
    const [lo, hi] = [Math.min(...own).toFixed(2), Math.max(...own).toFixed(2)];
    return lo === hi ? lo : `${lo}〜${hi}`;
  })];
}));

table('施設の時間と費用 (一番上の段階)', ['施設', '段階', '分', '燃/弾/鋼/ボ'], [...COMMON_FACILITIES, { id: 'unique' as FacilityId, name: '固有の施設', maxLevel: UNIQUE_MAX_LEVEL }, ...FORWARD_FACILITIES]
  .map((f) => [f.name, f.maxLevel, facilityMinutes(f.id, f.maxLevel), fmt(facilityCost(f.id, f.maxLevel)).replace(/ \/ /g, '/')]));

table('昇進にかかる時間 (日本、1 つ下の階級から)', ['階級', '一番重い条件', '戦闘', '時間'], rankHours().map((r) => [r.name, r.heaviest, r.battles.toFixed(0), r.hours.toFixed(1)]));

const LEVELS = [5, 10, 20, 40, 70, 100];
table('艦長の育ち (4 隻撃沈の勝利で数えた戦闘)', ['Lv', ...LEVELS.map(String)], [['戦闘', ...LEVELS.map((l) => num(battlesForLevel(l)))]]);

table('遠征 (ボーキは 2 倍で数えた合計)', ['遠征', '分', '隻', '1 時間', '1 隻・1 時間'], EXPEDITIONS.map((e) => [e.name, e.minutes, e.ships, num(expeditionPerShipHour(e) * e.ships), num(expeditionPerShipHour(e))]));

table('イベントの任務 (10 件の合計)', ['イベント', '資源 (ボーキ 2 倍)', 'ゴールド'], eventBoards().map((b) => [EVENT_NAME[b.kind as EventKind], num(b.worth), b.gold]));

table('海の上の敵 (危険度ごとの巡回艦隊、日本)', ['危険度', '隻', '強さ', '素の艦隊で並ぶ階級', '外洋の報酬 燃/弾/鋼/ボ'], dangerRows().map((r) => [r.danger, r.ships, num(r.enemy), RANKS[r.rank]?.name ?? '元帥でも届かない', fmt(r.reward).replace(/ \/ /g, '/')]));

const forts = fortControls(PLAYABLE_NATIONS);
table('広い海 (国ごと)', ['国', '敵に会う数 (世界の 1 時間)', '一番遠い作戦海域 (燃料)', '燃料 50 を超える海域', '年表の作戦 (一番遠い / 一番強い)', '発見 (近く / 全部)', '要塞の海の制海権', '50% までの勝ち'], PLAYABLE_NATIONS.map((n) => {
  const fuels = areaFuels(n).sort((a, b) => b.fuel - a.fuel);
  const ops = operationReach(n);
  const found = discoveryCounts(n);
  const fort = forts.find((f) => f.nation === n)!;
  return [
    ja(n), encountersPerHour(n).toFixed(2), `${fuels[0].area} ${num(fuels[0].fuel)}`, fuels.filter((f) => f.fuel > 50).length,
    `${num(Math.max(...ops.map((o) => o.fuel)))} / ×${Math.max(...ops.map((o) => o.strength)).toFixed(2)}`, `${found.near} / ${found.all}`,
    `${num(fort.base)}%`, fort.wins ?? `届かない (あと ${num(fort.short)})`,
  ];
}));
out.push(`制海権の収入が 1 時間の収入に占める割合: ${ECONOMY.phases.map((p) => `${p.label} ${(seaIncomeShare(p) * 100).toFixed(0)}%`).join('・')}。1 回の戦闘の収入 (ボーキ 2 倍): ${ECONOMY.phases.map((p) => num(worthOf(hourBudget(p).income.battle) / p.battlesPerHour)).join(' / ')}。`, '');

const text = out.join('\n');
console.log(text);
if (process.argv.includes('--write')) {
  const version = __APP_VERSION__;
  writeFileSync('docs/balance/tables.md', `# バランスの表 — ${version}\n\n\`npm run balance -- --write\` が書く。手で直さない (手順は \`docs/specs/systems/balance-review.md\`)。\n\n${text}`);
}
