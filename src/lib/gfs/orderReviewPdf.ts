import { addDaysYmd, getExpectedArrivalSchedule, getWeekdayCharYmd } from '@/lib/gfs/orderCalc';
import { getSupplierOrderChannel } from '@/lib/gfs/supplierOrderChannels';
import type { DailyWarehouseLoad, ItemSplitPlan, StorageZone } from '@/lib/gfs/splitDelivery';

export type OrderReviewPdfMode = 'today' | 'weekly';

export interface OrderReviewPdfItem {
  id: number;
  name: string;
  supplier: string;
  zone: StorageZone;
  leadDays: number;
  leadLabel: string; // 'D-1' | 'D-2' | 'D-7'
  orderDay: string;
  pattern: string; // '매일' | '주5일' | '월수금' | '화목토' | '수금' | '화금' | '기타'
  pack: number;
  boxPrice: number;
  totalStock: number;
  incoming: number;
  dailyUsage: number;
  stockDays: number;
  targetDays: number;
  dayQty: number; // 선택된 기준 요일(오늘) 발주 박스
  week: number[]; // [월, 화, 수, 목, 금, 토]
  weekTotal: number;
  expectedInYmd: string;
  splitPlan?: ItemSplitPlan | null;
  isCritical: boolean;
  isOverstocked: boolean;
  isPastScheduledDeletion: boolean;
  isStaged?: boolean;
  /** 실DB 발주방법(orderMethod)에서 파싱한 채널/마감 (없으면 엑셀 기준 마스터로 보완) */
  orderChannel?: string;
  cutoffTime?: string | null;
  cutoffMinutes?: number | null;
}

/** 품목의 발주채널·마감시각: 실DB 값 우선, 없으면 엑셀 발주시트 기준 마스터 */
function resolveItemChannel(it: OrderReviewPdfItem) {
  const fallback = getSupplierOrderChannel(it.supplier);
  if (it.cutoffTime && it.cutoffMinutes !== null && it.cutoffMinutes !== undefined) {
    return {
      channel: it.orderChannel || fallback.channel,
      deadline: it.cutoffTime,
      deadlineHour: it.cutoffMinutes / 60,
      note: fallback.note,
    };
  }
  return { ...fallback, channel: it.orderChannel || fallback.channel };
}

export interface OrderReviewPdfParams {
  mode: OrderReviewPdfMode;
  orderDate: string; // YYYY-MM-DD (기준 발주일)
  dayIdx: number; // 0=월 .. 5=토
  weekDates: string[]; // ['2026-12-07', ..., '2026-12-12']
  strategyLabel?: string;
  items: OrderReviewPdfItem[];
  postSplitLoad: DailyWarehouseLoad[];
  splitItemCount: number;
  shiftedBoxesTotal: number;
  overCapDateCount: number;
  includePrintToolbar?: boolean;
}

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const fmt = (n: number) => Math.round(Number(n || 0)).toLocaleString('ko-KR');
const fmtDec = (n: number, d = 1) => (Number.isFinite(Number(n)) ? Number(n).toFixed(d) : '0');
const shortDate = (ymd?: string) => {
  if (!ymd || !ymd.includes('-')) return '-';
  const [, m, d] = ymd.split('-');
  return `${Number(m)}/${Number(d)}`;
};
const zoneLabel = (z: StorageZone) => (z === 'cold' ? '냉장' : z === 'frozen' ? '냉동' : '상온');
const zoneBadge = (z: StorageZone) => {
  if (z === 'cold') return '<span class="badge b-cold">냉장</span>';
  if (z === 'frozen') return '<span class="badge b-frozen">냉동</span>';
  return '<span class="badge b-ambient">상온</span>';
};
const patternLabel = (p: string) => (p === '주5일' ? '월~금' : p);

function calcArrivalYmdForOrder(orderYmd: string, leadDays: number): string {
  const raw = addDaysYmd(orderYmd, Math.max(1, leadDays));
  const dow = getWeekdayCharYmd(raw);
  if (dow === '일') return addDaysYmd(raw, 1);
  return raw;
}

function describeOrderDaysForSupplier(pattern: string, leadDays: number): string {
  const isD1 = leadDays <= 1;
  if (pattern === '매일') return isD1 ? '월~금 (익일 입고)' : '월~금 (D+2 입고)';
  if (pattern === '주5일') return isD1 ? '월~목 (화~금 입고)' : '월~목 (수~토 입고)';
  if (pattern === '월수금') return isD1 ? '화(수)·목(금)·토(월)' : '월(수)·수(금)·금(차주월)';
  if (pattern === '화목토') return isD1 ? '월(화)·수(목)·금(토)' : '화(목)·목(토)·금/토(차주화)';
  if (pattern === '화목금') return isD1 ? '월(화)·수(목)·목(금)' : '화(목)·수(금)·금(차주화)';
  if (pattern === '수금') return isD1 ? '화(수)·목(금)' : '월(수)·수(금)';
  if (pattern === '화금') return isD1 ? '월(화)·목(금)' : '금/토(화)·수(금)';
  return isD1 ? '입고 전날(D-1)' : '입고 2일전(D-2)';
}

export function buildOrderReviewPdfHtml(params: OrderReviewPdfParams): string {
  const {
    mode,
    orderDate,
    dayIdx,
    weekDates,
    strategyLabel = '표준 전략',
    items,
    postSplitLoad,
    splitItemCount,
    shiftedBoxesTotal,
    overCapDateCount,
    includePrintToolbar = true,
  } = params;

  const DAY_CHARS = ['월', '화', '수', '목', '금', '토'];
  const dayChar = DAY_CHARS[dayIdx] || getWeekdayCharYmd(orderDate);
  const weekStart = weekDates[0] || orderDate;
  const weekEnd = weekDates[5] || addDaysYmd(weekStart, 5);

  const todayOrderItems = items.filter((x) => x.dayQty > 0);
  const weekOrderItems = items.filter((x) => x.weekTotal > 0);
  const zeroItems = items.filter((x) => x.weekTotal <= 0);
  const criticalItems = items
    .filter((x) => x.isCritical && (mode === 'today' ? x.dayQty > 0 : x.weekTotal > 0))
    .sort((a, b) => a.stockDays - b.stockDays || b.weekTotal - a.weekTotal);

  const todayTotalBoxes = todayOrderItems.reduce((s, x) => s + x.dayQty, 0);
  const todayTotalAmount = todayOrderItems.reduce((s, x) => s + x.dayQty * x.boxPrice, 0);
  const weekTotalBoxes = weekOrderItems.reduce((s, x) => s + x.weekTotal, 0);
  const weekTotalAmount = weekOrderItems.reduce((s, x) => s + x.weekTotal * x.boxPrice, 0);
  const activeUsageRows = items.filter((x) => x.dailyUsage > 0).length;

  // ── 1. 오늘 마감시간 타임라인 체크리스트 ──
  type DeadlineSupplierEntry = {
    supplier: string;
    leadLabel: string;
    pattern: string;
    channel: string;
    deadline: string;
    deadlineHour: number;
    note?: string;
    itemCount: number;
    boxes: number;
    amount: number;
    hasCritical: boolean;
    hasSplit: boolean;
  };
  const todaySupMap = new Map<string, DeadlineSupplierEntry>();
  for (const it of todayOrderItems) {
    const ch = resolveItemChannel(it);
    const k = `${it.supplier}||${it.leadLabel}`;
    if (!todaySupMap.has(k)) {
      todaySupMap.set(k, {
        supplier: it.supplier,
        leadLabel: it.leadLabel,
        pattern: it.pattern,
        channel: ch.channel,
        deadline: ch.deadline,
        deadlineHour: ch.deadlineHour,
        note: ch.note,
        itemCount: 0,
        boxes: 0,
        amount: 0,
        hasCritical: false,
        hasSplit: false,
      });
    }
    const e = todaySupMap.get(k)!;
    e.itemCount += 1;
    e.boxes += it.dayQty;
    e.amount += it.dayQty * it.boxPrice;
    if (it.isCritical) e.hasCritical = true;
    if (it.splitPlan?.isSplit) e.hasSplit = true;
  }
  const todayDeadlineList = Array.from(todaySupMap.values()).sort(
    (a, b) => a.deadlineHour - b.deadlineHour || a.channel.localeCompare(b.channel) || b.boxes - a.boxes
  );

  const deadlineBuckets = new Map<string, DeadlineSupplierEntry[]>();
  for (const entry of todayDeadlineList) {
    const bKey = entry.deadline === '수시' ? '수시 마감' : `${entry.deadline} 마감`;
    if (!deadlineBuckets.has(bKey)) deadlineBuckets.set(bKey, []);
    deadlineBuckets.get(bKey)!.push(entry);
  }

  // ── 2. 입고일별 D-1 / D-2 발주 회사 캘린더 ──
  type ArrivalCellEntry = {
    supplier: string;
    pattern: string;
    orderDateYmd: string;
    orderDow: string;
    boxes: number;
    isSplitLeg?: boolean;
  };
  const arrivalCalendar = new Map<string, { d1: Map<string, ArrivalCellEntry>; d2: Map<string, ArrivalCellEntry> }>();

  const addArrivalEntry = (
    arrivalYmd: string,
    leadBucket: 'd1' | 'd2',
    supplier: string,
    pattern: string,
    orderYmd: string,
    boxes: number,
    isSplitLeg = false
  ) => {
    if (!arrivalYmd || boxes <= 0) return;
    if (!arrivalCalendar.has(arrivalYmd)) {
      arrivalCalendar.set(arrivalYmd, { d1: new Map(), d2: new Map() });
    }
    const bucket = arrivalCalendar.get(arrivalYmd)![leadBucket];
    const key = `${supplier}||${orderYmd}`;
    if (!bucket.has(key)) {
      bucket.set(key, {
        supplier,
        pattern,
        orderDateYmd: orderYmd,
        orderDow: getWeekdayCharYmd(orderYmd),
        boxes: 0,
        isSplitLeg,
      });
    }
    const e = bucket.get(key)!;
    e.boxes += boxes;
    if (isSplitLeg) e.isSplitLeg = true;
  };

  for (const it of weekOrderItems) {
    const leadBucket: 'd1' | 'd2' = it.leadDays <= 1 ? 'd1' : 'd2';
    for (let i = 0; i < 6; i++) {
      const q = i === dayIdx ? it.dayQty : it.week[i] || 0;
      if (q <= 0) continue;
      const oYmd = weekDates[i] || addDaysYmd(weekStart, i);
      if (i === dayIdx && it.splitPlan?.isSplit && it.splitPlan.legs.length >= 2) {
        for (const leg of it.splitPlan.legs) {
          addArrivalEntry(leg.deliveryDate, leadBucket, it.supplier, it.pattern, oYmd, leg.qty, true);
        }
      } else {
        const arrYmd =
          i === dayIdx && it.expectedInYmd
            ? it.expectedInYmd
            : getExpectedArrivalSchedule({
                baseOrderYmd: oYmd,
                supplier: it.supplier,
                orderDay: it.orderDay,
                leadDays: it.leadDays,
              }).expectedInYmd || calcArrivalYmdForOrder(oYmd, it.leadDays);
        addArrivalEntry(arrYmd, leadBucket, it.supplier, it.pattern, oYmd, q, false);
      }
    }
  }
  const sortedArrivalDates = Array.from(arrivalCalendar.keys()).sort();

  // ── 3. 거래처별 매칭 일람표 ──
  type SupplierMasterRow = {
    supplier: string;
    leadLabel: string;
    leadDays: number;
    pattern: string;
    orderDay: string;
    channel: string;
    deadline: string;
    note?: string;
    itemCount: number;
    week: number[];
    weekBoxes: number;
    weekAmount: number;
  };
  const supMasterMap = new Map<string, SupplierMasterRow>();
  for (const it of weekOrderItems) {
    const ch = resolveItemChannel(it);
    const k = `${it.supplier}||${it.leadLabel}||${it.pattern}`;
    if (!supMasterMap.has(k)) {
      supMasterMap.set(k, {
        supplier: it.supplier,
        leadLabel: it.leadLabel,
        leadDays: it.leadDays,
        pattern: it.pattern,
        orderDay: it.orderDay || patternLabel(it.pattern),
        channel: ch.channel,
        deadline: ch.deadline,
        note: ch.note,
        itemCount: 0,
        week: [0, 0, 0, 0, 0, 0],
        weekBoxes: 0,
        weekAmount: 0,
      });
    }
    const row = supMasterMap.get(k)!;
    row.itemCount += 1;
    row.weekBoxes += it.weekTotal;
    row.weekAmount += it.weekTotal * it.boxPrice;
    for (let i = 0; i < 6; i++) {
      row.week[i] += i === dayIdx ? it.dayQty : it.week[i] || 0;
    }
  }
  const supplierMasterRows = Array.from(supMasterMap.values()).sort(
    (a, b) => a.leadDays - b.leadDays || a.pattern.localeCompare(b.pattern) || b.weekBoxes - a.weekBoxes
  );

  // ── 4. 리드타임 × 납품패턴 매트릭스 ──
  const leadOrder = ['D-1', 'D-2', 'D-7'];
  const patternOrder = ['매일', '주5일', '월수금', '화목토', '화목금', '수금', '화금', '기타'];
  const matrixRows: Array<{
    l: string;
    p: string;
    total: number;
    activeCnt: number;
    dayItems: number;
    dayBoxes: number;
    weekItems: number;
    weekBoxes: number;
    weekAmt: number;
  }> = [];
  for (const l of leadOrder) {
    for (const p of patternOrder) {
      const grp = items.filter((x) => x.leadLabel === l && x.pattern === p);
      if (grp.length === 0) continue;
      matrixRows.push({
        l,
        p,
        total: grp.length,
        activeCnt: grp.filter((x) => x.dailyUsage > 0).length,
        dayItems: grp.filter((x) => x.dayQty > 0).length,
        dayBoxes: grp.reduce((s, x) => s + x.dayQty, 0),
        weekItems: grp.filter((x) => x.weekTotal > 0).length,
        weekBoxes: grp.reduce((s, x) => s + x.weekTotal, 0),
        weekAmt: grp.reduce((s, x) => s + x.weekTotal * x.boxPrice, 0),
      });
    }
  }

  // ── 5. 상세 품목 그룹핑 ──
  const targetDetailItems = mode === 'today' ? todayOrderItems : weekOrderItems;
  const groupedSections: Array<{
    title: string;
    list: OrderReviewPdfItem[];
    dayBoxes: number;
    weekBoxes: number;
    amt: number;
  }> = [];
  for (const l of leadOrder) {
    for (const p of patternOrder) {
      const list = targetDetailItems.filter((x) => x.leadLabel === l && x.pattern === p);
      if (list.length === 0) continue;
      groupedSections.push({
        title: `${l} · ${patternLabel(p)}`,
        list,
        dayBoxes: list.reduce((s, x) => s + x.dayQty, 0),
        weekBoxes: list.reduce((s, x) => s + x.weekTotal, 0),
        amt: list.reduce((s, x) => s + (mode === 'today' ? x.dayQty : x.weekTotal) * x.boxPrice, 0),
      });
    }
  }

  const renderNote = (it: OrderReviewPdfItem) => {
    const parts: string[] = [];
    if (it.splitPlan?.isSplit && it.splitPlan.legs.length >= 2) {
      const legsTxt = it.splitPlan.legs
        .map((l) => `${shortDate(l.deliveryDate)}(${l.weekday}) ${l.qty}b`)
        .join(' · ');
      parts.push(`<strong class="split-txt">분할 ${it.splitPlan.legs.length}회: ${legsTxt}</strong>`);
    } else if (it.dayQty > 0) {
      const inStr = it.expectedInYmd
        ? `${shortDate(it.expectedInYmd)}(${getWeekdayCharYmd(it.expectedInYmd)}) 입고`
        : '-';
      parts.push(`<span>${inStr}</span>`);
    } else {
      const firstDow = it.week.findIndex((q) => q > 0);
      const dChar = DAY_CHARS[firstDow] || '';
      parts.push(`<span class="muted">${dChar}요일 첫발주</span>`);
    }
    if (it.isCritical) parts.push('<span class="crit-tag">긴급</span>');
    return parts.join(' ');
  };

  const renderZeroReason = (it: OrderReviewPdfItem) => {
    if (it.isPastScheduledDeletion) return '단종/삭제예정';
    if (it.name.includes('스팸(340g*20캔)')) return '고미트 대체완료';
    if (it.dailyUsage <= 0) return '일소모 0 (미사용)';
    if (it.isOverstocked) return `과잉재고 (${fmtDec(it.stockDays, 0)}일)`;
    if (it.incoming > 0 && it.totalStock >= it.dailyUsage * it.targetDays) {
      return `기발주 포함 충분 (${fmtDec(it.stockDays, 1)}일 ≥ ${it.targetDays}일)`;
    }
    return `재고 충분 (${fmtDec(it.stockDays, 1)}일 ≥ ${it.targetDays}일)`;
  };

  const modeTitle =
    mode === 'today'
      ? `${shortDate(orderDate)}(${dayChar}) 오늘 발주 결재용 검토표`
      : `${shortDate(weekStart)}(월)~${shortDate(weekEnd)}(토) 주간 전품목 예상발주 검토표`;

  const printToolbarHtml = includePrintToolbar
    ? `<div class="no-print toolbar">
        <div class="tb-left">
          <strong>🖨️ (주)GFS ${esc(modeTitle)}</strong>
          <span class="tb-sub">A4 가로 최적화 · 우측 버튼으로 PDF 저장 또는 인쇄하세요.</span>
        </div>
        <div class="tb-right">
          <button class="tb-btn tb-primary" onclick="window.print()">인쇄 / PDF 저장</button>
          <button class="tb-btn tb-close" onclick="window.close()">닫기</button>
        </div>
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<title>(주)GFS ${esc(modeTitle)}</title>
<style>
  @page {
    size: A4 landscape;
    margin: 10mm 10mm 12mm 10mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif;
    font-size: 10.5px;
    line-height: 1.4;
    color: #0f172a;
    margin: 0;
    padding: 0;
    background: #fff;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 999;
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #0f172a;
    color: #fff;
    padding: 10px 18px;
    margin-bottom: 14px;
    font-size: 13px;
  }
  .tb-sub { font-size: 11.5px; color: #cbd5e1; margin-left: 12px; }
  .tb-right { display: flex; gap: 8px; }
  .tb-btn {
    border: none;
    border-radius: 6px;
    padding: 7px 15px;
    font-size: 12.5px;
    font-weight: 700;
    cursor: pointer;
  }
  .tb-primary { background: #10b981; color: #fff; }
  .tb-close { background: #334155; color: #e2e8f0; }
  .wrap { padding: ${includePrintToolbar ? '0 16px 24px 16px' : '0'}; }
  @media print {
    .no-print { display: none !important; }
    .wrap { padding: 0 !important; }
  }

  /* Header + 결재란 */
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 3px solid #0f172a;
    padding-bottom: 10px;
    margin-bottom: 12px;
    gap: 16px;
  }
  .doc-title h1 {
    font-size: 21px;
    font-weight: 900;
    margin: 0;
    color: #0f172a;
    letter-spacing: -0.4px;
  }
  .doc-title .sub {
    font-size: 11px;
    color: #475569;
    margin-top: 4px;
  }
  .approval-box {
    border-collapse: collapse;
    width: auto;
    margin: 0;
    font-size: 10px;
  }
  .approval-box th, .approval-box td {
    border: 1.2px solid #334155;
    text-align: center;
    padding: 3px 12px;
  }
  .approval-box th {
    background: #f1f5f9;
    font-weight: 800;
    width: 66px;
    color: #0f172a;
  }
  .approval-box td {
    height: 36px;
  }

  /* KPI Cards */
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 10px;
    margin-bottom: 12px;
  }
  .kpi {
    border: 1.2px solid #cbd5e1;
    border-radius: 8px;
    padding: 9px 12px;
    background: #f8fafc;
  }
  .kpi.accent { background: #eff6ff; border-color: #93c5fd; }
  .kpi.danger { background: #fef2f2; border-color: #fca5a5; }
  .kpi .label { font-size: 9.5px; color: #64748b; font-weight: 700; }
  .kpi .val { font-size: 16px; font-weight: 900; color: #0f172a; margin-top: 2px; letter-spacing: -0.3px; }
  .kpi.accent .val { color: #1d4ed8; }
  .kpi.danger .val { color: #b91c1c; }
  .kpi .desc { font-size: 9px; color: #475569; margin-top: 2px; }

  .rule-box {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-left: 4px solid #2563eb;
    padding: 7px 12px;
    border-radius: 0 6px 6px 0;
    margin-bottom: 12px;
    font-size: 10px;
    color: #334155;
  }
  .rule-box strong { color: #0f172a; }

  /* Section Headings */
  h2 {
    font-size: 13.5px;
    font-weight: 800;
    color: #0f172a;
    margin: 12px 0 7px 0;
    padding-bottom: 4px;
    border-bottom: 2px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    page-break-after: avoid;
  }
  h2 .pill {
    font-size: 10px;
    font-weight: 700;
    background: #e2e8f0;
    color: #1e293b;
    padding: 2px 10px;
    border-radius: 12px;
  }
  h3 {
    font-size: 11.5px;
    font-weight: 800;
    color: #1e3a8a;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    padding: 5px 10px;
    border-radius: 5px;
    margin: 10px 0 5px 0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    page-break-after: avoid;
  }

  /* Tables */
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
    font-size: 10px;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 4.5px 6px;
    text-align: left;
    vertical-align: middle;
  }
  th {
    background: #f1f5f9;
    color: #1e293b;
    font-weight: 800;
    text-align: center;
    white-space: nowrap;
    font-size: 9.8px;
  }
  tbody tr:nth-child(even) { background: #fafbfc; }
  tr { page-break-inside: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; white-space: nowrap; }
  .bold { font-weight: 700; }
  .day-hi { background: #eff6ff !important; font-weight: 800; color: #1d4ed8; font-size: 10.5px; }
  .zero-cell { color: #cbd5e1; }
  .crit-row { background: #fef2f2 !important; }
  .split-row { background: #f0fdf4 !important; }
  .tfoot td {
    background: #f1f5f9 !important;
    font-weight: 800;
    border-top: 2px solid #475569;
    font-size: 10.2px;
  }

  /* Badges */
  .badge {
    display: inline-block;
    padding: 1.5px 6px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 800;
    white-space: nowrap;
  }
  .b-cold { background: #dbeafe; color: #1d4ed8; }
  .b-frozen { background: #e0e7ff; color: #4338ca; }
  .b-ambient { background: #fef3c7; color: #92400e; }
  .b-d1 { background: #dcfce7; color: #166534; }
  .b-d2 { background: #e0e7ff; color: #3730a3; }
  .crit-tag {
    display: inline-block;
    background: #dc2626;
    color: #fff;
    padding: 1px 5px;
    border-radius: 3px;
    font-size: 8.5px;
    font-weight: 800;
    margin-left: 4px;
  }
  .split-tag {
    display: inline-block;
    background: #059669;
    color: #fff;
    padding: 1px 5px;
    border-radius: 3px;
    font-size: 8.5px;
    font-weight: 800;
    margin-left: 4px;
  }
  .split-txt { color: #047857; }
  .muted { color: #64748b; font-size: 9px; }
  .page-break { page-break-before: always; }

  /* Full-width Deadline Timeline Sections (3-column clean grid per slot) */
  .slot-block {
    border: 1.2px solid #cbd5e1;
    border-radius: 6px;
    margin-bottom: 8px;
    overflow: hidden;
    page-break-inside: avoid;
  }
  .slot-head {
    background: #1e293b;
    color: #fff;
    padding: 4.5px 10px;
    font-size: 11px;
    font-weight: 800;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .slot-head.urgent { background: #b91c1c; }
  .slot-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 5px;
    padding: 6px 8px;
    background: #fff;
  }
  .sup-card {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border: 1px solid #e2e8f0;
    border-radius: 5px;
    padding: 4.5px 8px;
    background: #f8fafc;
    gap: 6px;
  }
  .sup-card.crit { background: #fef2f2; border-color: #fecaca; }
  .sup-left {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .sup-name {
    font-size: 10.2px;
    font-weight: 800;
    color: #0f172a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sup-meta {
    font-size: 9px;
    color: #475569;
    white-space: nowrap;
  }
  .sup-right {
    font-size: 11px;
    font-weight: 900;
    color: #1d4ed8;
    white-space: nowrap;
  }
  .chk {
    display: inline-block;
    width: 11px;
    height: 11px;
    border: 1.4px solid #334155;
    border-radius: 2px;
    flex-shrink: 0;
    vertical-align: middle;
    background: #fff;
  }

  /* Arrival Calendar Chips */
  .cal-chip {
    display: inline-block;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 4px;
    padding: 2.5px 7px;
    margin: 2px 4px 2px 0;
    font-size: 9.8px;
    white-space: nowrap;
  }
  .cal-chip.split {
    background: #ecfdf5;
    border-color: #6ee7b7;
    color: #065f46;
  }
  .cal-qty {
    color: #1d4ed8;
    font-weight: 900;
    margin-left: 3px;
  }
  .cal-chip.split .cal-qty { color: #047857; }

  .two-col {
    display: grid;
    grid-template-columns: 1.25fr 1fr;
    gap: 12px;
  }
  .small-table { font-size: 9.2px; }
  .small-table th, .small-table td { padding: 3.5px 5px; }
</style>
</head>
<body>
${printToolbarHtml}
<div class="wrap">

<!-- PAGE 1: 결재 헤더 + KPI + 오늘 발주 마감시간 체크리스트 -->
<div class="doc-header">
  <div class="doc-title">
    <h1>(주)GFS ${esc(modeTitle)}</h1>
    <div class="sub">
      기준 발주일: <strong>${esc(orderDate)} (${dayChar})</strong> &nbsp;·&nbsp; 주간 범위: ${shortDate(weekStart)}(월)~${shortDate(weekEnd)}(토) &nbsp;·&nbsp; 전략: ${esc(strategyLabel)} &nbsp;·&nbsp; 출력: ${esc(new Date().toLocaleString('ko-KR'))}
    </div>
  </div>
  <table class="approval-box">
    <thead>
      <tr>
        <th rowspan="2" style="width:28px;padding:3px 5px;">결<br/>재</th>
        <th>담당</th>
        <th>팀장</th>
        <th>대표</th>
      </tr>
    </thead>
    <tbody>
      <tr><td></td><td></td><td></td></tr>
    </tbody>
  </table>
</div>

<div class="kpi-grid">
  <div class="kpi accent">
    <div class="label">${shortDate(orderDate)}(${dayChar}) 오늘 발주</div>
    <div class="val">${fmt(todayOrderItems.length)}개 · ${fmt(todayTotalBoxes)}박스</div>
    <div class="desc">예상금액 ${fmt(todayTotalAmount)}원 (${todayDeadlineList.length}개 거래처)</div>
  </div>
  <div class="kpi">
    <div class="label">주간 전체 (월~토)</div>
    <div class="val">${fmt(weekOrderItems.length)}개 · ${fmt(weekTotalBoxes)}박스</div>
    <div class="desc">예상금액 ${fmt(weekTotalAmount)}원</div>
  </div>
  <div class="kpi">
    <div class="label">전체 점검 품목</div>
    <div class="val">${fmt(items.length)}개</div>
    <div class="desc">BOM 활성 ${fmt(activeUsageRows)} · 비활성 ${fmt(items.length - activeUsageRows)}</div>
  </div>
  <div class="kpi">
    <div class="label">자동 분할입고</div>
    <div class="val">${fmt(splitItemCount)}건 (${fmt(shiftedBoxesTotal)}b 분산)</div>
    <div class="desc">창고 한도 초과일: ${overCapDateCount}일 (오후입고 +1.5일 적용)</div>
  </div>
  <div class="kpi danger">
    <div class="label">결품 초임박 (&lt;1.5일)</div>
    <div class="val">${fmt(criticalItems.length)}개 품목</div>
    <div class="desc">미입고 0 · 최우선 발주 필수</div>
  </div>
</div>

<h2>🕒 1. ${shortDate(orderDate)}(${dayChar}) 발주 마감시간 체크리스트 <span class="pill">총 ${todayDeadlineList.length}개 거래처 · ${todayOrderItems.length}품목 · ${fmt(todayTotalBoxes)}박스</span></h2>

${Array.from(deadlineBuckets.entries())
  .map(([bTitle, list]) => {
    const bBoxes = list.reduce((s, x) => s + x.boxes, 0);
    const isUrgent = list.some((x) => x.deadlineHour < 13);
    return `<div class="slot-block">
      <div class="slot-head ${isUrgent ? 'urgent' : ''}">
        <span>${isUrgent ? '🔥 ' : ''}${esc(bTitle)} — ${list.length}개 거래처</span>
        <span>합계 ${fmt(bBoxes)}박스</span>
      </div>
      <div class="slot-grid">
        ${list
          .map(
            (e) => `<div class="sup-card ${e.hasCritical ? 'crit' : ''}">
              <div class="sup-left">
                <span class="chk"></span>
                <div style="min-width:0;">
                  <div class="sup-name">${esc(e.supplier)}${e.hasCritical ? '<span class="crit-tag">긴급</span>' : ''}${e.hasSplit ? '<span class="split-tag">분할</span>' : ''}</div>
                  <div class="sup-meta">${esc(e.channel)} · ${esc(e.leadLabel)} · ${e.itemCount}품목</div>
                </div>
              </div>
              <div class="sup-right">${fmt(e.boxes)}b</div>
            </div>`
          )
          .join('')}
      </div>
    </div>`;
  })
  .join('')}

<!-- PAGE 2: 입고일별 D-1 / D-2 캘린더 + 창고 부하 + 리드타임 요약 -->
<div class="page-break"></div>
<h2>📅 2. 입고일별 D-1 / D-2 도착 예정 회사 캘린더 <span class="pill">입고일 기준 어느 날 발주한 회사가 들어오는지 확인</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:88px;">입고예정일</th>
      <th style="width:52px;">구분</th>
      <th style="width:76px;">발주일</th>
      <th>입고 예정 거래처 · 박스수</th>
      <th style="width:62px;">소계</th>
    </tr>
  </thead>
  <tbody>
    ${sortedArrivalDates
      .map((arrYmd) => {
        const dayData = arrivalCalendar.get(arrYmd)!;
        const d1List = Array.from(dayData.d1.values()).sort((a, b) => b.boxes - a.boxes);
        const d2List = Array.from(dayData.d2.values()).sort((a, b) => b.boxes - a.boxes);
        const arrDow = getWeekdayCharYmd(arrYmd);
        const sum1 = d1List.reduce((s, x) => s + x.boxes, 0);
        const sum2 = d2List.reduce((s, x) => s + x.boxes, 0);
        const totalRowsForDate = (d1List.length > 0 ? 1 : 0) + (d2List.length > 0 ? 1 : 0);
        const rowsHtml: string[] = [];

        if (d1List.length > 0) {
          const orderDows = Array.from(new Set(d1List.map((x) => `${shortDate(x.orderDateYmd)}(${x.orderDow})`))).join(', ');
          rowsHtml.push(`<tr>
            <td class="ctr bold" rowspan="${totalRowsForDate}" style="background:#f8fafc;font-size:10.5px;">${shortDate(arrYmd)} (${arrDow})<br/><span class="muted">총 ${fmt(sum1 + sum2)}b</span></td>
            <td class="ctr"><span class="badge b-d1">D-1</span></td>
            <td class="ctr bold">${esc(orderDows)}</td>
            <td>${d1List
              .map(
                (x) =>
                  `<span class="cal-chip ${x.isSplitLeg ? 'split' : ''}"><strong>${esc(x.supplier)}</strong><span class="cal-qty">${fmt(x.boxes)}b</span></span>`
              )
              .join('')}</td>
            <td class="num bold">${fmt(sum1)}b</td>
          </tr>`);
        }
        if (d2List.length > 0) {
          const orderDows = Array.from(new Set(d2List.map((x) => `${shortDate(x.orderDateYmd)}(${x.orderDow})`))).join(', ');
          rowsHtml.push(`<tr>
            ${d1List.length === 0 ? `<td class="ctr bold" style="background:#f8fafc;font-size:10.5px;">${shortDate(arrYmd)} (${arrDow})<br/><span class="muted">총 ${fmt(sum2)}b</span></td>` : ''}
            <td class="ctr"><span class="badge b-d2">D-2</span></td>
            <td class="ctr bold">${esc(orderDows)}</td>
            <td>${d2List
              .map(
                (x) =>
                  `<span class="cal-chip ${x.isSplitLeg ? 'split' : ''}"><strong>${esc(x.supplier)}</strong>${x.isSplitLeg ? ' <span class="muted">분할</span>' : ''}<span class="cal-qty">${fmt(x.boxes)}b</span></span>`
              )
              .join('')}</td>
            <td class="num bold">${fmt(sum2)}b</td>
          </tr>`);
        }
        return rowsHtml.join('');
      })
      .join('')}
  </tbody>
</table>

<div class="two-col" style="margin-top:10px;">
  <div>
    <h2>📊 3. 리드타임 × 납품패턴별 집계 <span class="pill">전품목 ${fmt(items.length)}개</span></h2>
    <table>
      <thead>
        <tr>
          <th>리드</th>
          <th>패턴</th>
          <th>전체</th>
          <th>활성</th>
          <th>${dayChar} 품목</th>
          <th>${dayChar} 박스</th>
          <th>주간 품목</th>
          <th>주간 박스</th>
          <th>주간 금액</th>
        </tr>
      </thead>
      <tbody>
        ${matrixRows
          .map(
            (r) => `<tr>
          <td class="ctr bold">${esc(r.l)}</td>
          <td class="ctr">${esc(patternLabel(r.p))}</td>
          <td class="num">${fmt(r.total)}</td>
          <td class="num">${fmt(r.activeCnt)}</td>
          <td class="num">${fmt(r.dayItems)}</td>
          <td class="num bold">${fmt(r.dayBoxes)}b</td>
          <td class="num">${fmt(r.weekItems)}</td>
          <td class="num bold">${fmt(r.weekBoxes)}b</td>
          <td class="num">${fmt(r.weekAmt)}원</td>
        </tr>`
          )
          .join('')}
        <tr class="tfoot">
          <td colspan="2" class="ctr">합계</td>
          <td class="num">${fmt(items.length)}</td>
          <td class="num">${fmt(activeUsageRows)}</td>
          <td class="num">${fmt(todayOrderItems.length)}</td>
          <td class="num">${fmt(todayTotalBoxes)}b</td>
          <td class="num">${fmt(weekOrderItems.length)}</td>
          <td class="num">${fmt(weekTotalBoxes)}b</td>
          <td class="num">${fmt(weekTotalAmount)}원</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div>
    <h2>🧊 4. ${shortDate(orderDate)}(${dayChar}) 발주분 창고 부하 <span class="pill">분할 후 기준</span></h2>
    <table>
      <thead>
        <tr>
          <th>입고예정일</th>
          <th>냉장(350b)</th>
          <th>냉동(250b)</th>
          <th>상온(350b)</th>
          <th>합계</th>
          <th>상태</th>
        </tr>
      </thead>
      <tbody>
        ${postSplitLoad
          .map(
            (d) => `<tr>
          <td class="ctr bold">${shortDate(d.deliveryDate)}(${d.weekday})</td>
          <td class="num">${fmt(d.cold)}b</td>
          <td class="num">${fmt(d.frozen)}b</td>
          <td class="num">${fmt(d.ambient)}b</td>
          <td class="num bold">${fmt(d.total)}b</td>
          <td class="ctr"><span class="badge ${d.coldOver || d.frozenOver || d.ambientOver ? 'b-ambient' : 'b-cold'}">${d.coldOver || d.frozenOver || d.ambientOver ? '주의' : '안전'}</span></td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>
    <div class="rule-box" style="margin-top:8px;">
      <strong>발주·분할 원칙:</strong> ① 거래처 리드타임(D-1/D-2)·납품요일 준수 &nbsp;|&nbsp; ② <strong>"당일 입고 = 익일 사용" (+1.5일)</strong> 오후 입고 안전선 고정 &nbsp;|&nbsp; ③ 과거 30일 P80 · 창고 한도 기반 대용량 자동 분할
    </div>
  </div>
</div>

<!-- PAGE 3: 거래처별 D-1/D-2 · 발주요일 ↔ 입고요일 매칭 일람표 -->
<div class="page-break"></div>
<h2>🏢 5. 거래처별 D-1/D-2 · 입고요일 ↔ 발주요일 일람표 <span class="pill">이번 주 발주대상 ${supplierMasterRows.length}개사 전체</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:28px;">No</th>
      <th>거래처명</th>
      <th style="width:46px;">리드</th>
      <th style="width:82px;">입고요일</th>
      <th style="width:140px;">발주 넣는 요일</th>
      <th style="width:105px;">발주채널 · 마감</th>
      <th style="width:40px;">품목</th>
      <th style="width:36px;">월</th>
      <th style="width:36px;">화</th>
      <th style="width:36px;">수</th>
      <th style="width:36px;">목</th>
      <th style="width:36px;">금</th>
      <th style="width:52px;">주간합</th>
      <th style="width:84px;">주간 예상금액</th>
    </tr>
  </thead>
  <tbody>
    ${supplierMasterRows
      .map(
        (s, idx) => `<tr>
      <td class="ctr">${idx + 1}</td>
      <td class="bold">${esc(s.supplier)}${s.note ? ` <span class="muted">(${esc(s.note)})</span>` : ''}</td>
      <td class="ctr"><span class="badge ${s.leadDays <= 1 ? 'b-d1' : 'b-d2'}">${esc(s.leadLabel)}</span></td>
      <td class="ctr">${esc(s.orderDay || patternLabel(s.pattern))}</td>
      <td class="ctr">${esc(describeOrderDaysForSupplier(s.pattern, s.leadDays))}</td>
      <td class="ctr">${esc(s.channel)} <strong>${esc(s.deadline)}</strong></td>
      <td class="num">${s.itemCount}</td>
      ${[0, 1, 2, 3, 4]
        .map((i) => `<td class="num ${s.week[i] > 0 ? 'day-hi' : 'zero-cell'}">${s.week[i] || '-'}</td>`)
        .join('')}
      <td class="num bold">${fmt(s.weekBoxes)}b</td>
      <td class="num">${fmt(s.weekAmount)}원</td>
    </tr>`
      )
      .join('')}
    <tr class="tfoot">
      <td colspan="6" class="ctr">합계 (${supplierMasterRows.length}개 거래처)</td>
      <td class="num">${weekOrderItems.length}</td>
      ${[0, 1, 2, 3, 4]
        .map((i) => `<td class="num">${fmt(supplierMasterRows.reduce((s, r) => s + r.week[i], 0))}b</td>`)
        .join('')}
      <td class="num">${fmt(weekTotalBoxes)}b</td>
      <td class="num">${fmt(weekTotalAmount)}원</td>
    </tr>
  </tbody>
</table>

${
  criticalItems.length > 0
    ? `
<!-- PAGE 4: 긴급 결품 초임박 품목 -->
<div class="page-break"></div>
<h2>🚨 6. 결품 초임박 긴급 발주 품목 (재고 1.5일 미만 · 미입고 0) <span class="pill">${criticalItems.length}개 품목 · 최우선 확인</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:26px;">No</th>
      <th style="width:42px;">리드</th>
      <th style="width:62px;">패턴</th>
      <th style="width:40px;">보관</th>
      <th>품목명</th>
      <th style="width:110px;">거래처</th>
      <th style="width:52px;">가용재고</th>
      <th style="width:46px;">일소모</th>
      <th style="width:48px;">버팀일</th>
      <th style="width:46px;">${dayChar}발주</th>
      <th style="width:50px;">주간합</th>
      <th style="width:56px;">1차입고</th>
      <th style="width:36px;">확인</th>
    </tr>
  </thead>
  <tbody>
    ${criticalItems
      .map(
        (it, idx) => `<tr class="crit-row">
      <td class="ctr">${idx + 1}</td>
      <td class="ctr bold">${esc(it.leadLabel)}</td>
      <td class="ctr">${esc(patternLabel(it.pattern))}</td>
      <td class="ctr">${zoneBadge(it.zone)}</td>
      <td class="bold">${esc(it.name)}</td>
      <td>${esc(it.supplier)}</td>
      <td class="num">${fmtDec(it.totalStock, 1)}</td>
      <td class="num">${fmtDec(it.dailyUsage, 1)}</td>
      <td class="num bold" style="color:#b91c1c;">${fmtDec(it.stockDays, 2)}일</td>
      <td class="num day-hi">${fmt(it.dayQty)}b</td>
      <td class="num bold">${fmt(it.weekTotal)}b</td>
      <td class="ctr">${shortDate(it.expectedInYmd)}</td>
      <td class="ctr"><span class="chk"></span></td>
    </tr>`
      )
      .join('')}
  </tbody>
</table>`
    : ''
}

<!-- DETAIL SECTION: 발주 품목 상세 -->
<div class="page-break"></div>
<h2>📋 7. ${mode === 'today' ? `${shortDate(orderDate)}(${dayChar}) 오늘 발주 품목 상세` : '주간 발주 필요 전 품목 상세'} <span class="pill">${targetDetailItems.length}개 품목 · ${fmt(mode === 'today' ? todayTotalBoxes : weekTotalBoxes)}박스 · ${fmt(mode === 'today' ? todayTotalAmount : weekTotalAmount)}원</span></h2>

${groupedSections
  .map(
    (sec) => `
<h3>
  <span>${esc(sec.title)} (${sec.list.length}개 품목)</span>
  <span>${dayChar}요일 ${fmt(sec.dayBoxes)}b · 주간 ${fmt(sec.weekBoxes)}b (${fmt(sec.amt)}원)</span>
</h3>
<table>
  <thead>
    <tr>
      <th style="width:26px;">No</th>
      <th style="width:38px;">보관</th>
      <th>품목명</th>
      <th style="width:104px;">거래처</th>
      <th style="width:52px;">가용재고</th>
      <th style="width:44px;">기발주</th>
      <th style="width:46px;">일소모</th>
      <th style="width:54px;">버팀/목표</th>
      ${[0, 1, 2, 3, 4]
        .map(
          (i) =>
            `<th style="width:28px;${i === dayIdx ? 'background:#1d4ed8;color:#fff;' : ''}">${DAY_CHARS[i]}</th>`
        )
        .join('')}
      <th style="width:44px;">주간합</th>
      ${mode === 'today' ? `<th style="width:44px;">수정(b)</th>` : ''}
      <th style="width:72px;">예상금액</th>
      <th style="width:155px;">입고 · 분할 안내</th>
      <th style="width:32px;">확인</th>
    </tr>
  </thead>
  <tbody>
    ${sec.list
      .map(
        (it, idx) => `<tr class="${it.splitPlan?.isSplit ? 'split-row' : it.isCritical ? 'crit-row' : ''}">
      <td class="ctr">${idx + 1}</td>
      <td class="ctr">${zoneBadge(it.zone)}</td>
      <td class="bold">${esc(it.name)}</td>
      <td>${esc(it.supplier)}</td>
      <td class="num">${fmtDec(it.totalStock, 1)}</td>
      <td class="num">${it.incoming > 0 ? fmtDec(it.incoming, 0) : '-'}</td>
      <td class="num">${fmtDec(it.dailyUsage, 1)}</td>
      <td class="ctr">${fmtDec(it.stockDays, 1)} / ${it.targetDays}일</td>
      ${[0, 1, 2, 3, 4]
        .map((i) => {
          const q = it.week[i] || 0;
          const isTodayCol = i === dayIdx;
          const cls = isTodayCol && q > 0 ? 'day-hi' : q > 0 ? 'bold' : 'zero-cell';
          return `<td class="num ${cls}" style="${isTodayCol ? 'background:#eff6ff;' : ''}">${q || '-'}</td>`;
        })
        .join('')}
      <td class="num bold">${fmt(it.weekTotal)}b</td>
      ${mode === 'today' ? `<td class="ctr"></td>` : ''}
      <td class="num">${(mode === 'today' ? it.dayQty : it.weekTotal) * it.boxPrice > 0 ? fmt((mode === 'today' ? it.dayQty : it.weekTotal) * it.boxPrice) : '단가미입력'}</td>
      <td>${renderNote(it)}</td>
      <td class="ctr"><span class="chk"></span></td>
    </tr>`
      )
      .join('')}
  </tbody>
</table>
`
  )
  .join('')}

${
  mode === 'weekly' && zeroItems.length > 0
    ? `
<!-- SECTION: 재고 충분 / 미발주 전 품목 -->
<div class="page-break"></div>
<h2>✅ 8. 재고 충분 · 미발주 전 품목 점검 내역 <span class="pill">총 ${zeroItems.length}개 품목 (전수 확인 완료)</span></h2>
<table class="small-table">
  <thead>
    <tr>
      <th style="width:28px;">No</th>
      <th style="width:38px;">리드</th>
      <th style="width:58px;">패턴</th>
      <th style="width:36px;">보관</th>
      <th>품목명</th>
      <th style="width:105px;">거래처</th>
      <th style="width:52px;">가용재고</th>
      <th style="width:46px;">기발주</th>
      <th style="width:46px;">일소모</th>
      <th style="width:44px;">버팀일</th>
      <th style="width:40px;">목표일</th>
      <th style="width:165px;">미발주 사유</th>
    </tr>
  </thead>
  <tbody>
    ${zeroItems
      .map(
        (it, idx) => `<tr>
      <td class="ctr">${idx + 1}</td>
      <td class="ctr">${esc(it.leadLabel)}</td>
      <td class="ctr">${esc(patternLabel(it.pattern))}</td>
      <td class="ctr">${zoneLabel(it.zone)}</td>
      <td>${esc(it.name)}</td>
      <td>${esc(it.supplier)}</td>
      <td class="num">${fmtDec(it.totalStock, 1)}</td>
      <td class="num">${it.incoming > 0 ? fmtDec(it.incoming, 0) : '-'}</td>
      <td class="num">${it.dailyUsage > 0 ? fmtDec(it.dailyUsage, 1) : '0'}</td>
      <td class="num">${it.dailyUsage > 0 ? `${fmtDec(it.stockDays, 1)}일` : '-'}</td>
      <td class="num">${it.targetDays > 0 ? `${it.targetDays}일` : '-'}</td>
      <td>${esc(renderZeroReason(it))}</td>
    </tr>`
      )
      .join('')}
  </tbody>
</table>
`
    : ''
}

</div>
</body>
</html>`;
}
