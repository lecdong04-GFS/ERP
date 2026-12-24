import { escapeHtml } from '@/lib/sanitize';
import type { RoomTaskRow, TaskIngredientRow } from './recipeWorkOrderEngine';

export type CompactShiftChoice = '2편' | '1편' | 'BOTH_SPLIT' | 'ALL';
export type CompactSheetShift = '2편' | '1편' | '전체';

export interface CompactRoomBadge {
  label: string;
  className: 'rm-froz' | 'rm-cold' | 'rm-cut' | 'rm-cook' | 'rm-rice' | 'rm-weigh' | 'rm-amb';
  tailwind: string;
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function formatKoreanDateWithDay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!m) return isoDate || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dow = WEEKDAY_KO[d.getDay()] || '';
  return `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일 (${dow})`;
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
      // Keep numbers that are part of explicit spec like (3,900원) or 10월, only trim trailing shift digit after Korean/paren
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
  if (/상온/.test(raw)) {
    return { label: '상온고', className: 'rm-amb', tailwind: 'bg-slate-100 border-slate-400 text-slate-700' };
  }
  if (/냉동/.test(raw) && /보관|창고|고$/.test(raw)) {
    return { label: '냉동고', className: 'rm-froz', tailwind: 'bg-sky-100 border-sky-400 text-sky-900' };
  }
  if (/육류/.test(raw)) {
    return { label: '육류냉장', className: 'rm-cold', tailwind: 'bg-blue-100 border-blue-400 text-blue-900' };
  }
  if (/채소/.test(raw) && /냉장|보관|고$/.test(raw)) {
    return { label: '채소냉장', className: 'rm-cold', tailwind: 'bg-blue-100 border-blue-400 text-blue-900' };
  }
  if (/냉장/.test(raw)) {
    return { label: '냉장고', className: 'rm-cold', tailwind: 'bg-blue-100 border-blue-400 text-blue-900' };
  }
  if (/커팅/.test(raw)) {
    return { label: '커팅실', className: 'rm-cut', tailwind: 'bg-emerald-100 border-emerald-400 text-emerald-900' };
  }
  if (/채소작업/.test(raw)) {
    return { label: '채소실', className: 'rm-cut', tailwind: 'bg-emerald-100 border-emerald-400 text-emerald-900' };
  }
  if (/튀김|오븐/.test(raw)) {
    return { label: '튀김실', className: 'rm-cook', tailwind: 'bg-orange-100 border-orange-400 text-orange-900' };
  }
  if (/조리/.test(raw)) {
    return { label: '조리실', className: 'rm-cook', tailwind: 'bg-orange-100 border-orange-400 text-orange-900' };
  }
  if (/취반.*계량/.test(raw)) {
    return { label: '취반계량', className: 'rm-rice', tailwind: 'bg-yellow-100 border-yellow-500 text-yellow-900' };
  }
  if (/취반|로터리/.test(raw)) {
    return { label: '취반실', className: 'rm-rice', tailwind: 'bg-yellow-100 border-yellow-500 text-yellow-900' };
  }
  if (/계량.*소스/.test(raw)) {
    return { label: '계량(소스)', className: 'rm-weigh', tailwind: 'bg-purple-100 border-purple-400 text-purple-900' };
  }
  if (/계량.*양념/.test(raw)) {
    return { label: '계량(양념)', className: 'rm-weigh', tailwind: 'bg-purple-100 border-purple-400 text-purple-900' };
  }
  if (/계량.*분말/.test(raw)) {
    return { label: '계량(분말)', className: 'rm-weigh', tailwind: 'bg-purple-100 border-purple-400 text-purple-900' };
  }
  if (/계량.*냉동|해동/.test(raw)) {
    return { label: '계량(냉동)', className: 'rm-weigh', tailwind: 'bg-purple-100 border-purple-400 text-purple-900' };
  }
  if (/계량|선별/.test(raw)) {
    return { label: '계량실', className: 'rm-weigh', tailwind: 'bg-purple-100 border-purple-400 text-purple-900' };
  }
  if (/샐러드/.test(raw)) {
    return { label: '샐러드실', className: 'rm-cut', tailwind: 'bg-teal-100 border-teal-400 text-teal-900' };
  }
  if (/성형/.test(raw)) {
    return { label: '성형장', className: 'rm-amb', tailwind: 'bg-slate-100 border-slate-400 text-slate-800' };
  }
  if (/부자재/.test(raw)) {
    return { label: '부자재실', className: 'rm-amb', tailwind: 'bg-slate-100 border-slate-400 text-slate-700' };
  }
  const short = raw.replace(/\(.*\)/g, '').slice(0, 5) || '기타';
  return { label: short, className: 'rm-amb', tailwind: 'bg-slate-100 border-slate-400 text-slate-700' };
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
    `${x.ing.name}(${fmtCompactQty(x.qty, x.ing.unit)}${x.ing.unit})`;

  const first = active[0];
  return {
    main: {
      name: first.ing.name,
      qtyText: `${fmtCompactQty(first.qty, first.ing.unit)}${first.ing.unit}`,
    },
    subs: active.slice(1).map(formatItem),
  };
}

export function shiftPillInfo(shift: CompactSheetShift): { label: string; bg: string; border: string; text: string; lightBg: string } {
  if (shift === '2편') {
    return { label: '2편 (오전)', bg: '#1d4ed8', border: '#1d4ed8', text: '#1e3a8a', lightBg: '#eff6ff' };
  }
  if (shift === '1편') {
    return { label: '1편 (오후)', bg: '#0f766e', border: '#0f766e', text: '#115e59', lightBg: '#f0fdfa' };
  }
  return { label: '전체 합산 (2편+1편)', bg: '#334155', border: '#334155', text: '#0f172a', lightBg: '#f1f5f9' };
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
      const pill = shiftPillInfo(sheet);
      const eaCount = sheet === '2편' ? shift2Ea : sheet === '1편' ? shift1Ea : totalOrderEa;
      const isDense = sheetTasks.length > 22;
      const isVeryDense = sheetTasks.length > 30;
      const denseClass = isVeryDense ? 'very-dense' : isDense ? 'dense' : '';

      // Group consecutive rows by gyeName if viewing multiple sub-rooms
      const rowHtmls: string[] = [];
      let prevGye = '';
      sheetTasks.forEach((t, idx) => {
        if (!isSingleRoom && t.gyeName !== prevGye) {
          prevGye = t.gyeName;
          rowHtmls.push(
            `<tr class="group-row"><td colspan="10">■ ${escapeHtml(t.gyeName)} — ${escapeHtml(sheet === '전체' ? '합산' : `${sheet} 단독`)}</td></tr>`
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
                ? `<div class="mat-main">${escapeHtml(main.name)} (${escapeHtml(main.qtyText)})</div>`
                : `<div class="muted-c">-</div>`
            }
            ${subs.length > 0 ? `<div class="mat-sub">+ ${escapeHtml(subs.join(', '))}</div>` : ''}
          </td>
          <td class="c rooms">
            ${badges
              .map((b) => `<div class="rm-wrap"><span class="rm ${b.className}">${escapeHtml(b.label)}</span></div>`)
              .join('')}
            ${moreCount > 0 ? `<div class="rm-more">+${moreCount}곳</div>` : ''}
            ${badges.length === 0 ? `<span class="muted-c">-</span>` : ''}
          </td>
          <td class="c op">${escapeHtml(op)}</td>
          <td class="task">
            <div>${escapeHtml(t.name)}${t.riceColorBadge ? `<span class="rice-tag">${escapeHtml(t.riceColorBadge)}</span>` : ''}</div>
            ${batch !== null ? `<div class="batch">${batch.toFixed(1)}배치</div>` : ''}
            ${manualNote ? `<div class="manual-time">시간 ${escapeHtml(manualNote)}</div>` : ''}
          </td>
          <td class="r qty">${fmtCompactQty(qty, t.unit)}<span class="u">${escapeHtml(fmtCompactUnit(t.unit))}</span></td>
          <td class="c time">${escapeHtml(defaultStart)}</td>
          <td class="c time">:</td>
          <td class="c"><span class="chk"></span></td>
        </tr>`);
      });

      const emptyRowHtml =
        sheetTasks.length === 0
          ? `<tr><td colspan="10" style="padding:28px;text-align:center;color:#64748b;font-weight:700;">${escapeHtml(pill.label)}에 해당하는 작업 지시가 없습니다.</td></tr>`
          : '';

      const groupBanner = isSingleRoom
        ? `<tr class="group-row"><td colspan="10">■ ${escapeHtml(roomTitle)} — ${escapeHtml(sheet === '전체' ? '2편+1편 합산' : `${sheet} 작업 지시`)}</td></tr>`
        : '';

      return `<div class="page ${denseClass} ${pageIdx < sheets.length - 1 ? 'page-break' : ''}">
        <div class="hdr">
          <div>
            <h1 class="hdr-title">작업지시서<span class="hdr-room">${escapeHtml(roomTitle)}</span></h1>
            <div class="hdr-sub">(주)GFS · ${escapeHtml(dateLabel)} · ${escapeHtml(sheet === '전체' ? '전체 합산 출력' : `${sheet} 단독 1장`)}</div>
          </div>
          <table class="sign">
            <tr><th rowspan="2" style="padding:2px 5px;width:24px;">결<br/>재</th><th>담당</th><th>검토</th><th>승인</th></tr>
            <tr><td></td><td></td><td></td></tr>
          </table>
        </div>
        <div class="meta">
          <div class="pill" style="border-color:${pill.border};">
            <b style="background:${pill.bg};">편명</b>
            <span style="color:${pill.text};background:${pill.lightBg};">${escapeHtml(pill.label)}</span>
          </div>
          <span style="font-weight:700;color:#334155;">수주 <b>${eaCount.toLocaleString()}개</b> 기준 · 총 <b>${sheetTasks.length}건</b></span>
          ${startHint ? `<span class="hint-pill">${escapeHtml(startHint)}</span>` : ''}
          <span class="meta-right">A4 세로 압축 · ${pageIdx + 1}/${sheets.length}장</span>
        </div>

        <table class="wo">
          <colgroup>
            <col style="width:3.8%;" />
            <col style="width:23.0%;" />
            <col style="width:21.2%;" />
            <col style="width:8.2%;" />
            <col style="width:5.0%;" />
            <col style="width:14.2%;" />
            <col style="width:12.2%;" />
            <col style="width:4.2%;" />
            <col style="width:4.2%;" />
            <col style="width:4.0%;" />
          </colgroup>
          <thead>
            <tr>
              <th>순서</th>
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
            ${groupBanner}
            ${emptyRowHtml || rowHtmls.join('')}
          </tbody>
        </table>

        <div class="ftr">
          <span>※ 시작·종료 시각과 완료 체크를 현장에서 수기 기록해 주세요.</span>
          <span>${escapeHtml(workDate)} · ${escapeHtml(roomTitle)} (${escapeHtml(pill.label)})</span>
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
  @page { size: A4 portrait; margin: 7mm 6mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif;
    color: #0f172a;
    -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 100%;
    padding: 0;
    background: #fff;
    display: flex;
    flex-direction: column;
  }
  .page-break {
    page-break-after: always;
    break-after: page;
  }
  .hdr {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2.5px solid #0f172a;
    padding-bottom: 6px;
    margin-bottom: 7px;
  }
  .hdr-title {
    font-size: 22px;
    font-weight: 900;
    letter-spacing: 0.08em;
    margin: 0;
    line-height: 1.1;
  }
  .hdr-room {
    display: inline-block;
    margin-left: 8px;
    padding: 2px 10px;
    background: #0f172a;
    color: #fff;
    font-size: 13.5px;
    font-weight: 800;
    border-radius: 4px;
    letter-spacing: 0;
    vertical-align: middle;
  }
  .hdr-sub {
    font-size: 10.2px;
    color: #475569;
    margin-top: 3px;
    font-weight: 600;
  }
  .sign { border-collapse: collapse; flex: 0 0 auto; }
  .sign th, .sign td {
    border: 1px solid #334155;
    text-align: center;
    font-size: 9.8px;
  }
  .sign th { background: #f1f5f9; padding: 2px 8px; font-weight: 700; }
  .sign td { height: 26px; width: 44px; }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    margin-bottom: 6px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    border: 1.5px solid #1d4ed8;
    border-radius: 4px;
    overflow: hidden;
  }
  .pill b { color: #fff; padding: 2.5px 8px; font-weight: 800; }
  .pill span { padding: 2.5px 10px; font-weight: 900; font-size: 12.5px; }
  .hint-pill {
    font-size: 10px;
    font-weight: 800;
    padding: 2px 7px;
    border: 1px solid #f59e0b;
    background: #fffbeb;
    color: #92400e;
    border-radius: 4px;
  }
  .meta-right { margin-left: auto; color: #64748b; font-size: 9.6px; font-weight: 600; }

  table.wo {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  thead { display: table-header-group; }
  table.wo tr { page-break-inside: avoid; break-inside: avoid; }
  table.wo th, table.wo td {
    border: 1px solid #334155;
    padding: 4px 4px;
    font-size: 10.2px;
    line-height: 1.24;
  }
  table.wo thead th {
    background: #e2e8f0;
    font-weight: 900;
    font-size: 10.8px;
    text-align: center;
    border-top: 2px solid #0f172a;
    border-bottom: 2px solid #0f172a;
    padding: 6px 2px;
    white-space: nowrap;
  }
  table.wo tbody td {
    vertical-align: middle;
    word-break: keep-all;
  }
  table.wo tbody tr:nth-child(even) td { background: #f8fafc; }
  .group-row td {
    background: #e2e8f0 !important;
    font-weight: 900;
    font-size: 10.4px;
    padding: 4px 8px !important;
    border-top: 1.5px solid #0f172a !important;
    color: #0f172a;
  }
  .c { text-align: center; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .seq { font-weight: 900; font-size: 11px; color: #334155; }
  .prod {
    font-weight: 800;
    font-size: 11.6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: -0.04em;
    padding-left: 5px !important;
    padding-right: 4px !important;
  }
  .mat-main {
    font-weight: 800;
    font-size: 9.6px;
    color: #0f172a;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .mat-sub {
    font-size: 8.5px;
    color: #334155;
    margin-top: 1.5px;
    line-height: 1.2;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .rooms { padding: 2px 2px !important; }
  .rm-wrap { margin: 1.2px 0; }
  .rm {
    display: inline-block;
    font-size: 8.2px;
    font-weight: 800;
    padding: 1px 4px;
    border-radius: 3px;
    border: 0.8px solid;
    white-space: nowrap;
  }
  .rm-froz { background: #e0f2fe; border-color: #38bdf8; color: #0c4a6e; }
  .rm-cold { background: #dbeafe; border-color: #60a5fa; color: #1e3a8a; }
  .rm-cut { background: #d1fae5; border-color: #34d399; color: #065f46; }
  .rm-cook { background: #ffedd5; border-color: #fb923c; color: #9a3412; }
  .rm-rice { background: #fef9c3; border-color: #eab308; color: #713f12; }
  .rm-weigh { background: #f3e8ff; border-color: #a855f7; color: #581c87; }
  .rm-amb { background: #f1f5f9; border-color: #94a3b8; color: #334155; }
  .rm-more { font-size: 7.8px; color: #64748b; font-weight: 700; line-height: 1.1; }
  .op { font-weight: 900; font-size: 9.8px; white-space: nowrap; }
  .task {
    font-weight: 800;
    font-size: 9.8px;
    overflow: hidden;
    overflow-wrap: break-word;
    word-break: keep-all;
  }
  .rice-tag {
    display: inline-block;
    margin-left: 3px;
    font-size: 8px;
    font-weight: 800;
    padding: 0 3px;
    border: 1px solid #475569;
    border-radius: 2px;
    background: #fff;
  }
  .batch {
    display: inline-block;
    margin-top: 2px;
    padding: 0.5px 4.5px;
    font-size: 8.2px;
    font-weight: 800;
    background: #fef3c7;
    border: 0.8px solid #d97706;
    color: #92400e;
    border-radius: 3px;
  }
  .manual-time {
    display: inline-block;
    margin-top: 2px;
    margin-left: 3px;
    padding: 0.5px 4px;
    font-size: 8px;
    font-weight: 800;
    background: #eff6ff;
    border: 0.8px solid #3b82f6;
    color: #1e40af;
    border-radius: 3px;
  }
  .qty {
    font-weight: 900;
    font-size: 15.5px;
    color: #0f172a;
    white-space: nowrap;
    background: #f8fafc;
    letter-spacing: -0.02em;
    padding-right: 4px !important;
  }
  .u { font-size: 9px; color: #475569; font-weight: 700; margin-left: 1.5px; }
  .time { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: #475569; font-weight: 700; }
  .chk {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 1.6px solid #0f172a;
    border-radius: 2px;
    background: #fff;
    vertical-align: middle;
  }
  .muted-c { color: #94a3b8; font-weight: 700; }
  .ftr {
    margin-top: 6px;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    font-size: 9.2px;
    color: #475569;
    display: flex;
    justify-content: space-between;
  }

  /* Dense auto-scaling so 23~30+ task rooms still fit crisply on 1 portrait page */
  .page.dense table.wo th, .page.dense table.wo td { padding: 2.5px 3px; font-size: 9.2px; line-height: 1.18; }
  .page.dense .prod { font-size: 10.4px; }
  .page.dense .mat-main { font-size: 8.8px; }
  .page.dense .mat-sub { font-size: 7.8px; -webkit-line-clamp: 1; }
  .page.dense .task { font-size: 8.8px; }
  .page.dense .qty { font-size: 13.5px; }
  .page.dense .chk { width: 12px; height: 12px; }
  .page.dense .rm { font-size: 7.5px; padding: 0.5px 3px; }

  .page.very-dense table.wo th, .page.very-dense table.wo td { padding: 2px 2.5px; font-size: 8.4px; line-height: 1.14; }
  .page.very-dense .prod { font-size: 9.5px; }
  .page.very-dense .mat-main { font-size: 8.2px; }
  .page.very-dense .mat-sub { display: none; }
  .page.very-dense .task { font-size: 8.2px; }
  .page.very-dense .qty { font-size: 12px; }
  .page.very-dense .chk { width: 11px; height: 11px; }
  .page.very-dense .rm { font-size: 7px; padding: 0 2.5px; }
</style>
</head>
<body>
  ${pagesHtml}
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`;
}
