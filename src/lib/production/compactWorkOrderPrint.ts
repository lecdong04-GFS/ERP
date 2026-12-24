import { escapeHtml } from '@/lib/sanitize';
import type { RoomTaskRow, TaskIngredientRow } from './recipeWorkOrderEngine';

export type CompactShiftChoice = '2편' | '1편' | 'BOTH_SPLIT' | 'ALL';
export type CompactSheetShift = '2편' | '1편' | '전체';

export interface CompactRoomBadge {
  label: string;
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function formatKoreanDateWithDay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!m) return isoDate || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dow = WEEKDAY_KO[d.getDay()] || '';
  return `${m[1]}-${m[2]}-${m[3]} (${dow})`;
}

export function getTaskShiftQty(t: RoomTaskRow, shift: CompactSheetShift): number {
  if (shift === '2편') return Number(t.shift2Qty) || 0;
  if (shift === '1편') return Number(t.shift1Qty) || 0;
  return Number(t.totalQty) || 0;
}

export function getIngShiftQty(ing: TaskIngredientRow, shift: CompactSheetShift): number {
  if (shift === '2편') return Number(ing.shift2Qty) || 0;
  if (shift === '1편') return Number(ing.shift1Qty) || 0;
  return Number(ing.qty) || 0;
}

export function filterTasksForCompactShift(tasks: RoomTaskRow[], shift: CompactSheetShift): RoomTaskRow[] {
  if (shift === '전체') return tasks;
  return tasks.filter((t) => getTaskShiftQty(t, shift) > 0.0001);
}

export function getShiftBatchCount(t: RoomTaskRow, shift: CompactSheetShift): number | null {
  if (t.batchCount == null) return null;
  const qty = getTaskShiftQty(t, shift);
  if (qty <= 0) return null;
  if (t.baseQty > 0) return qty / t.baseQty;
  if (t.totalQty > 0) return (t.batchCount * qty) / t.totalQty;
  return null;
}

export function fmtCompactQty(n: number, unit?: string): string {
  if (!Number.isFinite(n) || Math.abs(n) < 0.0001) return '-';
  const u = (unit || '').trim().toLowerCase();
  const isMassOrVol = u === 'kg' || u === 'l' || u === 'g' || u === 'ml' || u === '캔' || u === '봉' || u === '솥' || u === '포';
  if (Math.abs(n - Math.round(n)) < 0.001) {
    return Math.round(n).toLocaleString();
  }
  if (!isMassOrVol && Math.abs(n) >= 10) {
    return Math.round(n).toLocaleString();
  }
  return n.toLocaleString(undefined, { maximumFractionDigits: 1, minimumFractionDigits: isMassOrVol && n < 100 ? 1 : 0 });
}

export function fmtCompactUnit(unit: string): string {
  const u = (unit || '').trim();
  if (u === 'Kg' || u === 'KG') return 'kg';
  return u;
}

export function shortProdName(raw: string): string {
  return (raw || '')
    .replace(/^\(주문\)/, '')
    .replace(/^이벤트\)/, '')
    .replace(/(1편|2편)$/, '')
    .replace(/[12]$/, (m, offset, str) => {
      const prev = str[offset - 1] || '';
      return /[가-힣)]/.test(prev) && str.length > 5 ? '' : m;
    })
    .trim();
}

export function shortProdList(usedInProducts: RoomTaskRow['usedInProducts'], fallbackName: string): string {
  if (!usedInProducts || usedInProducts.length === 0) {
    return shortProdName(fallbackName);
  }
  const uniqueNames: string[] = [];
  const seen = new Set<string>();
  for (const u of usedInProducts) {
    const cleaned = shortProdName(u.productName);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    uniqueNames.push(cleaned);
  }
  if (uniqueNames.length === 0) return shortProdName(fallbackName);
  if (uniqueNames.length === 1) return uniqueNames[0];
  return `${uniqueNames[0]} 외 ${uniqueNames.length - 1}`;
}

export function mapRoomBadge(fromGyeName: string): CompactRoomBadge {
  const raw = (fromGyeName || '').trim();
  if (/상온/.test(raw)) return { label: '상온고' };
  if (/냉동/.test(raw) && /보관|창고|고$/.test(raw)) return { label: '냉동고' };
  if (/육류/.test(raw)) return { label: '육류냉장' };
  if (/채소/.test(raw) && /냉장|보관|고$/.test(raw)) return { label: '채소냉장' };
  if (/냉장/.test(raw)) return { label: '냉장고' };
  if (/커팅/.test(raw)) return { label: '커팅실' };
  if (/채소작업/.test(raw)) return { label: '채소실' };
  if (/튀김|오븐/.test(raw)) return { label: '튀김실' };
  if (/조리/.test(raw)) return { label: '조리실' };
  if (/취반.*계량/.test(raw)) return { label: '취반계량' };
  if (/취반|로터리/.test(raw)) return { label: '취반실' };
  if (/계량.*소스/.test(raw)) return { label: '계량(소스)' };
  if (/계량.*양념/.test(raw)) return { label: '계량(양념)' };
  if (/계량.*분말/.test(raw)) return { label: '계량(분말)' };
  if (/계량.*냉동|해동/.test(raw)) return { label: '계량(냉동)' };
  if (/계량|선별/.test(raw)) return { label: '계량실' };
  if (/샐러드/.test(raw)) return { label: '샐러드실' };
  if (/성형/.test(raw)) return { label: '성형장' };
  if (/부자재/.test(raw)) return { label: '부자재실' };
  return { label: raw.replace(/\(.*\)/g, '').slice(0, 5) || '기타' };
}

export function getUniqueRoomBadges(
  ingredients: TaskIngredientRow[],
  shift: CompactSheetShift
): { shown: CompactRoomBadge[]; moreCount: number } {
  const seen = new Set<string>();
  const all: CompactRoomBadge[] = [];
  for (const ing of ingredients) {
    if (getIngShiftQty(ing, shift) <= 0.0001) continue;
    const b = mapRoomBadge(ing.fromGyeName);
    if (seen.has(b.label)) continue;
    seen.add(b.label);
    all.push(b);
  }
  const maxShow = 2;
  return {
    shown: all.slice(0, maxShow),
    moreCount: Math.max(0, all.length - maxShow),
  };
}

export function extractOpLabel(gyeName: string, taskName: string): string {
  const tn = (taskName || '');
  const gn = (gyeName || '');
  if (/계량/.test(gn)) return '계량';
  if (/미반/.test(gn)) return '취반';
  const parenMatch = /\(([^()]{1,6})\)\s*$/.exec(tn);
  if (parenMatch) {
    const inside = parenMatch[1].trim();
    if (/^(무침|믹싱|배합|데침|삶기|볶음|조림|튀김|구이|오븐|절단|세척|탈수|개봉|계량|취반|성형|포장|선별|해동|소독)$/.test(inside)) {
      return inside;
    }
  }
  if (/무침/.test(tn)) return '무침';
  if (/믹싱/.test(tn)) return '믹싱';
  if (/배합/.test(tn)) return '배합';
  if (/데침|삶기/.test(gn) || /데침|삶기/.test(tn)) return '데침';
  if (/볶음/.test(gn) || /볶음/.test(tn)) return '볶음';
  if (/조림/.test(tn)) return '조림';
  if (/튀김/.test(gn)) return '튀김';
  if (/오븐|구이/.test(gn)) return '구이';
  if (/커팅|절단/.test(gn)) return '절단';
  if (/세척/.test(gn)) return '세척';
  if (/탈수/.test(gn)) return '탈수';
  if (/개봉/.test(gn)) return '개봉';
  if (/소독/.test(gn)) return '소독';
  if (/선별/.test(gn)) return '선별';
  if (/해동/.test(gn)) return '해동';
  if (/포장/.test(gn)) return '포장';
  if (/성형/.test(gn)) return '성형';
  if (/로터리/.test(gn)) return '배합';
  if (/샐러드/.test(gn)) return '믹싱';
  return '작업';
}

export function getSortedShiftIngredients(ingredients: TaskIngredientRow[], shift: CompactSheetShift): {
  main: { name: string; qtyText: string } | null;
  subs: string[];
} {
  const active = ingredients
    .map((ing) => ({ ing, qty: getIngShiftQty(ing, shift) }))
    .filter((x) => x.qty > 0.0001);

  if (active.length === 0) return { main: null, subs: [] };

  const formatItem = (x: { ing: TaskIngredientRow; qty: number }) =>
    `${x.ing.name} ${fmtCompactQty(x.qty, x.ing.unit)}${x.ing.unit}`;

  const first = active[0];
  return {
    main: {
      name: first.ing.name,
      qtyText: `${fmtCompactQty(first.qty, first.ing.unit)}${first.ing.unit}`,
    },
    subs: active.slice(1).map(formatItem),
  };
}

export function shiftDisplayLabel(shift: CompactSheetShift): string {
  if (shift === '2편') return '2편 (오전)';
  if (shift === '1편') return '1편 (오후)';
  return '전체 (2편+1편)';
}

export function buildCompactWorkOrderHtml(params: {
  roomTitle: string;
  workDate: string;
  orderSourceDate?: string;
  shift2Ea: number;
  shift1Ea: number;
  totalOrderEa: number;
  tasks: RoomTaskRow[];
  sheets: CompactSheetShift[];
  manualTimeMap: Record<string, string>;
  isSingleRoom: boolean;
  startHint?: string;
}): string {
  const {
    roomTitle,
    workDate,
    shift2Ea,
    shift1Ea,
    totalOrderEa,
    tasks,
    sheets,
    manualTimeMap,
    isSingleRoom,
    startHint,
  } = params;

  const dateLabel = formatKoreanDateWithDay(workDate);

  const pagesHtml = sheets
    .map((sheet, pageIdx) => {
      const sheetTasks = filterTasksForCompactShift(tasks, sheet);
      const shiftLabel = shiftDisplayLabel(sheet);
      const eaCount = sheet === '2편' ? shift2Ea : sheet === '1편' ? shift1Ea : totalOrderEa;
      const isDense = sheetTasks.length > 22;
      const isVeryDense = sheetTasks.length > 30;
      const denseClass = isVeryDense ? 'very-dense' : isDense ? 'dense' : '';

      const rowHtmls: string[] = [];
      let prevGye = '';
      sheetTasks.forEach((t, idx) => {
        if (!isSingleRoom && t.gyeName !== prevGye) {
          prevGye = t.gyeName;
          rowHtmls.push(
            `<tr class="group-row"><td colspan="10">${escapeHtml(t.gyeName)}</td></tr>`
          );
        }
        const qty = getTaskShiftQty(t, sheet);
        const batch = getShiftBatchCount(t, sheet);
        const { main, subs } = getSortedShiftIngredients(t.ingredients, sheet);
        const { shown: badges, moreCount } = getUniqueRoomBadges(t.ingredients, sheet);
        const op = extractOpLabel(t.gyeName, t.name);
        const prodText = shortProdList(t.usedInProducts, t.name);
        const manualNote = (manualTimeMap[t.id] || '').trim();
        const isFirstForming = t.roomGroup === '성형장' && idx === 0;
        const defaultStart = isFirstForming ? (t.gyeCode === '5' ? '09:50' : '09:30') : ':';

        rowHtmls.push(`<tr>
          <td class="c seq">${idx + 1}</td>
          <td class="prod" title="${escapeHtml(prodText)}">${escapeHtml(prodText)}</td>
          <td class="mat">
            ${
              main
                ? `<div class="mat-main">${escapeHtml(main.name)} <span class="mat-qty">${escapeHtml(main.qtyText)}</span></div>`
                : `<div class="muted-c">-</div>`
            }
            ${subs.length > 0 ? `<div class="mat-sub">${escapeHtml(subs.join(', '))}</div>` : ''}
          </td>
          <td class="c rooms">
            ${badges.map((b) => `<div class="rm">${escapeHtml(b.label)}</div>`).join('')}
            ${moreCount > 0 ? `<div class="rm-more">외 ${moreCount}</div>` : ''}
            ${badges.length === 0 ? `<span class="muted-c">-</span>` : ''}
          </td>
          <td class="c op">${escapeHtml(op)}</td>
          <td class="task">
            <div>${escapeHtml(t.name)}${t.riceColorBadge ? `<span class="rice-tag">[${escapeHtml(t.riceColorBadge)}]</span>` : ''}</div>
            ${batch !== null || manualNote ? `<div class="task-meta">${batch !== null ? `${batch.toFixed(1)}배치` : ''}${batch !== null && manualNote ? ' · ' : ''}${manualNote ? `시간 ${escapeHtml(manualNote)}` : ''}</div>` : ''}
          </td>
          <td class="r qty">${fmtCompactQty(qty, t.unit)}<span class="u">${escapeHtml(fmtCompactUnit(t.unit))}</span></td>
          <td class="c time">${escapeHtml(defaultStart)}</td>
          <td class="c time">:</td>
          <td class="c"><span class="chk"></span></td>
        </tr>`);
      });

      const emptyRowHtml =
        sheetTasks.length === 0
          ? `<tr><td colspan="10" class="empty-cell">해당 편에 작업 지시가 없습니다.</td></tr>`
          : '';

      return `<div class="page ${denseClass} ${pageIdx < sheets.length - 1 ? 'page-break' : ''}">
        <div class="hdr">
          <div class="hdr-left">
            <h1 class="hdr-title">작업지시서</h1>
            <div class="hdr-sub">${escapeHtml(startHint ? `${startHint} · ` : '')}(주)GFS</div>
          </div>
          <table class="sign">
            <tr><th rowspan="2" class="sign-label">결<br/>재</th><th>담당</th><th>검토</th><th>승인</th></tr>
            <tr><td></td><td></td><td></td></tr>
          </table>
        </div>

        <table class="meta-grid">
          <colgroup>
            <col style="width:9%;" />
            <col style="width:23%;" />
            <col style="width:9%;" />
            <col style="width:16%;" />
            <col style="width:9%;" />
            <col style="width:16%;" />
            <col style="width:8%;" />
            <col style="width:10%;" />
          </colgroup>
          <tr>
            <th>작업실</th>
            <td class="meta-strong">${escapeHtml(roomTitle)}</td>
            <th>편명</th>
            <td class="meta-strong">${escapeHtml(shiftLabel)}</td>
            <th>작업일</th>
            <td class="num">${escapeHtml(dateLabel)}</td>
            <th>건수</th>
            <td class="num">${sheetTasks.length}건</td>
          </tr>
        </table>

        <table class="wo">
          <colgroup>
            <col style="width:3.0%;" />
            <col style="width:23.4%;" />
            <col style="width:21.2%;" />
            <col style="width:8.0%;" />
            <col style="width:4.8%;" />
            <col style="width:14.2%;" />
            <col style="width:10.0%;" />
            <col style="width:6.2%;" />
            <col style="width:6.2%;" />
            <col style="width:3.0%;" />
          </colgroup>
          <thead>
            <tr>
              <th>No</th>
              <th>제품명</th>
              <th>투입재료</th>
              <th>보관실</th>
              <th>구분</th>
              <th>작업명</th>
              <th>지시수량</th>
              <th>시작</th>
              <th>종료</th>
              <th>완료</th>
            </tr>
          </thead>
          <tbody>
            ${emptyRowHtml || rowHtmls.join('')}
          </tbody>
        </table>

        <div class="ftr">
          <span>※ 시작·종료 시각과 완료 여부를 현장에서 수기 기록해 주세요.</span>
          <span class="num">수주 ${eaCount.toLocaleString()}개 기준 · ${pageIdx + 1}/${sheets.length}</span>
        </div>
      </div>`;
    })
    .join('');

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>작업지시서 ${escapeHtml(roomTitle)} (${escapeHtml(workDate)})</title>
<style>
  @page { size: A4 portrait; margin: 8mm 7mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    font-family: "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif;
    color: #111111;
    -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 100%;
    background: #ffffff;
    display: flex;
    flex-direction: column;
  }
  .page-break {
    page-break-after: always;
    break-after: page;
  }
  .num { font-variant-numeric: tabular-nums; }

  /* 정통 전표 표제부 */
  .hdr {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    padding-bottom: 8px;
    gap: 12px;
  }
  .hdr-left { padding-bottom: 2px; }
  .hdr-title {
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: 0.24em;
    color: #111111;
    line-height: 1.1;
  }
  .hdr-sub {
    margin-top: 4px;
    font-size: 10px;
    font-weight: 400;
    color: #52525b;
  }
  .sign { border-collapse: collapse; flex: 0 0 auto; }
  .sign th, .sign td {
    border: 1px solid #111111;
    text-align: center;
    font-size: 9.5px;
    color: #111111;
  }
  .sign th {
    background: #f4f4f5;
    padding: 3px 8px;
    font-weight: 600;
  }
  .sign th.sign-label {
    width: 24px;
    padding: 2px 4px;
    line-height: 1.3;
  }
  .sign td {
    height: 28px;
    width: 48px;
    background: #ffffff;
  }

  /* 문서 정보 격자 */
  table.meta-grid {
    width: 100%;
    border-collapse: collapse;
    border: 1.5px solid #111111;
    margin-bottom: 8px;
    table-layout: fixed;
  }
  table.meta-grid th, table.meta-grid td {
    border: 0.75px solid #a1a1aa;
    padding: 4px 6px;
    font-size: 10.5px;
    line-height: 1.3;
  }
  table.meta-grid th {
    background: #f4f4f5;
    color: #3f3f46;
    font-weight: 600;
    text-align: center;
  }
  table.meta-grid td {
    color: #111111;
    font-weight: 500;
    text-align: center;
  }
  table.meta-grid td.meta-strong {
    font-weight: 700;
    font-size: 11px;
  }

  /* 본문 작업표 */
  table.wo {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    border: 1.5px solid #111111;
  }
  thead { display: table-header-group; }
  table.wo tr { page-break-inside: avoid; break-inside: avoid; }
  table.wo th, table.wo td {
    border: 0.75px solid #a1a1aa;
    padding: 5px 4px;
    font-size: 10px;
    line-height: 1.32;
  }
  table.wo thead th {
    background: #f4f4f5;
    color: #111111;
    font-weight: 700;
    font-size: 10.2px;
    text-align: center;
    border-bottom: 1.5px solid #111111;
    padding: 6px 2px;
    white-space: nowrap;
  }
  table.wo tbody td {
    vertical-align: middle;
    word-break: keep-all;
    color: #111111;
  }
  table.wo tbody tr:nth-child(even) td { background: #fafafa; }
  .group-row td {
    background: #e4e4e7 !important;
    font-weight: 700;
    font-size: 10px;
    padding: 4px 8px !important;
    border-top: 1.2px solid #111111 !important;
    border-bottom: 1px solid #71717a !important;
    color: #111111;
  }
  .empty-cell {
    padding: 28px !important;
    text-align: center;
    color: #71717a;
    font-weight: 500;
  }
  .c { text-align: center; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .seq { font-weight: 500; font-size: 10px; color: #3f3f46; }
  .prod {
    font-weight: 600;
    font-size: 11.4px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: -0.02em;
    padding-left: 5px !important;
    padding-right: 4px !important;
  }
  .mat-main {
    font-weight: 500;
    font-size: 9.6px;
    color: #111111;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .mat-qty {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .mat-sub {
    font-size: 8.4px;
    font-weight: 400;
    color: #52525b;
    margin-top: 2px;
    line-height: 1.28;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .rooms { padding: 3px 2px !important; }
  .rm {
    font-size: 8.5px;
    font-weight: 500;
    color: #27272a;
    line-height: 1.32;
    white-space: nowrap;
  }
  .rm-more {
    font-size: 8px;
    font-weight: 400;
    color: #71717a;
    line-height: 1.2;
  }
  .op {
    font-weight: 600;
    font-size: 9.6px;
    color: #111111;
    white-space: nowrap;
  }
  .task {
    font-weight: 600;
    font-size: 9.6px;
    color: #111111;
    overflow: hidden;
    overflow-wrap: break-word;
    word-break: keep-all;
  }
  .rice-tag {
    margin-left: 3px;
    font-size: 8.5px;
    font-weight: 500;
    color: #3f3f46;
  }
  .task-meta {
    margin-top: 2px;
    font-size: 8.4px;
    font-weight: 400;
    color: #52525b;
    font-variant-numeric: tabular-nums;
  }
  .qty {
    font-weight: 700;
    font-size: 15px;
    color: #111111;
    white-space: nowrap;
    letter-spacing: -0.01em;
    padding-right: 5px !important;
  }
  .u {
    font-size: 9px;
    color: #52525b;
    font-weight: 500;
    margin-left: 2px;
  }
  .time {
    font-family: ui-monospace, Menlo, monospace;
    font-size: 10.5px;
    color: #a1a1aa;
    font-weight: 400;
  }
  .chk {
    display: inline-block;
    width: 13px;
    height: 13px;
    border: 1.2px solid #111111;
    background: #ffffff;
    vertical-align: middle;
  }
  .muted-c { color: #a1a1aa; }

  .ftr {
    margin-top: 8px;
    padding-top: 5px;
    border-top: 0.75px solid #d4d4d8;
    font-size: 9px;
    color: #52525b;
    display: flex;
    justify-content: space-between;
  }

  /* 23건+ 자동 밀도 조정 (1장 인쇄 유지) */
  .page.dense table.wo th, .page.dense table.wo td { padding: 3px 3px; font-size: 9px; line-height: 1.2; }
  .page.dense .prod { font-size: 10.2px; }
  .page.dense .mat-main { font-size: 8.6px; }
  .page.dense .mat-sub { font-size: 7.8px; -webkit-line-clamp: 1; }
  .page.dense .task { font-size: 8.6px; }
  .page.dense .qty { font-size: 13px; }
  .page.dense .chk { width: 11px; height: 11px; }
  .page.dense .rm { font-size: 7.8px; }

  .page.very-dense table.wo th, .page.very-dense table.wo td { padding: 2px 2.5px; font-size: 8.2px; line-height: 1.15; }
  .page.very-dense .prod { font-size: 9.4px; }
  .page.very-dense .mat-main { font-size: 8px; }
  .page.very-dense .mat-sub { display: none; }
  .page.very-dense .task { font-size: 8px; }
  .page.very-dense .qty { font-size: 11.5px; }
  .page.very-dense .chk { width: 10px; height: 10px; }
  .page.very-dense .rm { font-size: 7.2px; }
</style>
</head>
<body>
  ${pagesHtml}
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;
}
