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
const patternLabel = (p: string) => (p === '주5일' ? '월~금(주5일)' : p);

/** 특정 발주일(dow) + 리드타임(leadDays) 기준 실제 입고예정일 계산 (일요일은 월요일로 순연) */
function calcArrivalYmdForOrder(orderYmd: string, leadDays: number): string {
  const raw = addDaysYmd(orderYmd, Math.max(1, leadDays));
  const dow = getWeekdayCharYmd(raw);
  if (dow === '일') return addDaysYmd(raw, 1);
  return raw;
}

/** 거래처의 패턴/리드타임 기반 발주요일 설명 문자열 생성 */
function describeOrderDaysForSupplier(pattern: string, leadDays: number): string {
  const isD1 = leadDays <= 1;
  if (pattern === '매일') return isD1 ? '월~금 (익일 입고)' : '월~금 (D+2 입고)';
  if (pattern === '주5일') return isD1 ? '월~목 (화~금 입고)' : '월~목 (수~토 입고)';
  if (pattern === '월수금') return isD1 ? '화(수)·목(금)·토(월)' : '월(수)·수(금)·금(차주월)';
  if (pattern === '화목토') return isD1 ? '월(화)·수(목)·금(토)' : '화(목)·목(토)·금/토(차주화)';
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

  // ── 1. 오늘 마감시간 타임라인 체크리스트 (발주일 = orderDate 기준) ──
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
    arrivalDates: Set<string>;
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
        arrivalDates: new Set<string>(),
        hasCritical: false,
        hasSplit: false,
      });
    }
    const e = todaySupMap.get(k)!;
    e.itemCount += 1;
    e.boxes += it.dayQty;
    e.amount += it.dayQty * it.boxPrice;
    if (it.isCritical) e.hasCritical = true;
    if (it.splitPlan?.isSplit) {
      e.hasSplit = true;
      for (const leg of it.splitPlan.legs) e.arrivalDates.add(leg.deliveryDate);
    } else if (it.expectedInYmd) {
      e.arrivalDates.add(it.expectedInYmd);
    }
  }
  const todayDeadlineList = Array.from(todaySupMap.values()).sort(
    (a, b) => a.deadlineHour - b.deadlineHour || a.channel.localeCompare(b.channel) || b.boxes - a.boxes
  );

  // 마감시간대별 그룹핑
  const deadlineBuckets = new Map<string, DeadlineSupplierEntry[]>();
  for (const entry of todayDeadlineList) {
    const bKey = entry.deadline === '수시' ? '수시 마감' : `${entry.deadline} 마감`;
    if (!deadlineBuckets.has(bKey)) deadlineBuckets.set(bKey, []);
    deadlineBuckets.get(bKey)!.push(entry);
  }

  // ── 2. 입고일별 D-1 / D-2 발주 회사 캘린더 ──
  // 각 입고일(arrivalYmd)마다 D-1 / D-2로 나눠 거래처별 박스 합계 집계
  type ArrivalCellEntry = {
    supplier: string;
    pattern: string;
    orderDateYmd: string;
    orderDow: string;
    boxes: number;
    isSplitLeg?: boolean;
    deadline: string;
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
    const ch = getSupplierOrderChannel(supplier);
    const key = `${supplier}||${orderYmd}`;
    if (!bucket.has(key)) {
      bucket.set(key, {
        supplier,
        pattern,
        orderDateYmd: orderYmd,
        orderDow: getWeekdayCharYmd(orderYmd),
        boxes: 0,
        isSplitLeg,
        deadline: ch.deadline,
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
      // 기준 발주일에 분할 계획이 있으면 분할 입고일별로 정확히 반영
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

  // ── 3. 거래처별 D-1/D-2 · 발주요일 ↔ 입고요일 매칭 일람표 (전체 발주대상 거래처) ──
  type SupplierMasterRow = {
    supplier: string;
    leadLabel: string;
    leadDays: number;
    pattern: string;
    orderDay: string;
    channel: string;
    deadline: string;
    deadlineHour: number;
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
        deadlineHour: ch.deadlineHour,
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
  const patternOrder = ['매일', '주5일', '월수금', '화목토', '수금', '화금', '기타'];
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

  // ── 5. 상세 품목 그룹핑 (mode에 따라 오늘 발주분만 or 주간 전체) ──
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
      if (it.splitPlan.reason) parts.push(`<span class="muted">(${esc(it.splitPlan.reason)})</span>`);
    } else {
      const inStr = it.expectedInYmd ? `${shortDate(it.expectedInYmd)}(${getWeekdayCharYmd(it.expectedInYmd)})입고` : '-';
      if (it.dayQty > 0) {
        parts.push(`1차 ${inStr}`);
      } else {
        const firstDow = it.week.findIndex((q) => q > 0);
        const dChar = DAY_CHARS[firstDow] || '';
        parts.push(`${dChar}요일 첫발주`);
      }
      if (it.isCritical) parts.push('<span class="crit-tag">긴급</span>');
    }
    return parts.join(' ');
  };

  const renderZeroReason = (it: OrderReviewPdfItem) => {
    if (it.isPastScheduledDeletion) return '단종/삭제예정';
    if (it.name.includes('스팸(340g*20캔)')) return '고미트 대체완료';
    if (it.dailyUsage <= 0) return '일소모 0 (비활성/미사용)';
    if (it.isOverstocked) return `과잉재고 (${fmtDec(it.stockDays, 0)}일)`;
    if (it.incoming > 0 && it.totalStock >= it.dailyUsage * it.targetDays) {
      return `기발주 포함 충분 (${fmtDec(it.stockDays, 1)}일 ≥ 목표 ${it.targetDays}일)`;
    }
    return `재고 충분 (${fmtDec(it.stockDays, 1)}일 ≥ 목표 ${it.targetDays}일)`;
  };

  const modeTitle =
    mode === 'today'
      ? `${shortDate(orderDate)}(${dayChar}) 오늘 발주 결재용 검토표`
      : `${shortDate(weekStart)}(월)~${shortDate(weekEnd)}(토) 주간 전품목 예상발주 검토표`;

  const printToolbarHtml = includePrintToolbar
    ? `<div class="no-print toolbar">
        <div class="tb-left">
          <strong>🖨️ (주)GFS ${esc(modeTitle)}</strong>
          <span class="tb-sub">A4 가로 최적화 · 브라우저 인쇄 창에서 [PDF로 저장] 또는 바로 인쇄하세요.</span>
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
    margin: 9mm 9mm 11mm 9mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif;
    font-size: 8.8px;
    line-height: 1.32;
    color: #1e293b;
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
    padding: 9px 16px;
    margin-bottom: 12px;
    font-size: 12px;
  }
  .tb-sub { font-size: 11px; color: #cbd5e1; margin-left: 10px; }
  .tb-right { display: flex; gap: 8px; }
  .tb-btn {
    border: none;
    border-radius: 6px;
    padding: 6px 14px;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }
  .tb-primary { background: #10b981; color: #fff; }
  .tb-close { background: #334155; color: #e2e8f0; }
  .wrap { padding: ${includePrintToolbar ? '0 14px 20px 14px' : '0'}; }
  @media print {
    .no-print { display: none !important; }
    .wrap { padding: 0 !important; }
  }

  /* Header + 결재란 */
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2.5px solid #0f172a;
    padding-bottom: 7px;
    margin-bottom: 8px;
    gap: 12px;
  }
  .doc-title h1 {
    font-size: 16.5px;
    margin: 0;
    color: #0f172a;
    letter-spacing: -0.3px;
  }
  .doc-title .sub {
    font-size: 9px;
    color: #475569;
    margin-top: 3px;
  }
  .approval-box {
    border-collapse: collapse;
    width: auto;
    margin: 0;
    font-size: 8px;
  }
  .approval-box th, .approval-box td {
    border: 1px solid #475569;
    text-align: center;
    padding: 2px 10px;
  }
  .approval-box th {
    background: #f1f5f9;
    font-weight: 700;
    width: 56px;
  }
  .approval-box td {
    height: 30px;
    color: #94a3b8;
  }

  .rule-box {
    background: #f1f5f9;
    border-left: 3.5px solid #2563eb;
    padding: 5px 9px;
    border-radius: 0 4px 4px 0;
    margin-bottom: 8px;
    font-size: 8.2px;
  }
  .rule-box strong { color: #0f172a; }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 7px;
    margin-bottom: 9px;
  }
  .kpi {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 6px 9px;
    background: #f8fafc;
  }
  .kpi.accent { background: #eff6ff; border-color: #93c5fd; }
  .kpi.danger { background: #fef2f2; border-color: #fca5a5; }
  .kpi .label { font-size: 7.8px; color: #64748b; font-weight: 600; }
  .kpi .val { font-size: 13.5px; font-weight: 800; color: #0f172a; margin-top: 1px; }
  .kpi.danger .val { color: #b91c1c; }
  .kpi .desc { font-size: 7.6px; color: #475569; margin-top: 1px; }

  h2 {
    font-size: 11px;
    color: #0f172a;
    margin: 8px 0 4px 0;
    padding-bottom: 2.5px;
    border-bottom: 1.5px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 .pill {
    font-size: 8px;
    font-weight: 700;
    background: #e2e8f0;
    color: #334155;
    padding: 1.5px 7px;
    border-radius: 10px;
  }
  h3 {
    font-size: 9.5px;
    color: #1e3a8a;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    padding: 3.5px 8px;
    border-radius: 4px;
    margin: 7px 0 3px 0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    page-break-after: avoid;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 5px;
    font-size: 8px;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 2.8px 4px;
    text-align: left;
    vertical-align: middle;
  }
  th {
    background: #f1f5f9;
    color: #334155;
    font-weight: 700;
    text-align: center;
    white-space: nowrap;
  }
  tr { page-break-inside: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; white-space: nowrap; }
  .bold { font-weight: 700; }
  .day-hi { background: #eff6ff; font-weight: 800; color: #1d4ed8; }
  .zero-cell { color: #cbd5e1; }
  .crit-row { background: #fef2f2; }
  .split-row { background: #f0fdf4; }

  .badge {
    display: inline-block;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 7.2px;
    font-weight: 700;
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
    padding: 0 3.5px;
    border-radius: 3px;
    font-size: 7px;
    font-weight: 700;
    margin-left: 2px;
  }
  .split-txt { color: #047857; }
  .muted { color: #64748b; font-size: 7.3px; }
  .page-break { page-break-before: always; }
  .tfoot td {
    background: #f8fafc;
    font-weight: 800;
    border-top: 1.5px solid #64748b;
  }
  .two-col {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    gap: 9px;
  }
  .timeline-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 6px;
    margin-bottom: 8px;
  }
  .tl-card {
    border: 1px solid #cbd5e1;
    border-radius: 5px;
    overflow: hidden;
    background: #fff;
  }
  .tl-head {
    background: #0f172a;
    color: #fff;
    padding: 3.5px 7px;
    font-size: 8.5px;
    font-weight: 800;
    display: flex;
    justify-content: space-between;
  }
  .tl-head.urgent { background: #b91c1c; }
  .tl-body { padding: 4px 6px; }
  .tl-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 2px 0;
    border-bottom: 1px dashed #e2e8f0;
    font-size: 7.8px;
    gap: 4px;
  }
  .tl-item:last-child { border-bottom: none; }
  .chk {
    display: inline-block;
    width: 9px;
    height: 9px;
    border: 1.2px solid #475569;
    border-radius: 1.5px;
    margin-right: 3px;
    vertical-align: middle;
  }
  .cal-chip {
    display: inline-block;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 3px;
    padding: 1.5px 4.5px;
    margin: 1.5px 2px 1.5px 0;
    font-size: 7.6px;
    white-space: nowrap;
  }
  .cal-chip.split {
    background: #ecfdf5;
    border-color: #6ee7b7;
    color: #065f46;
  }
  .small-table { font-size: 7.4px; }
  .small-table th, .small-table td { padding: 2px 3.5px; }
</style>
</head>
<body>
${printToolbarHtml}
<div class="wrap">

<!-- PAGE 1: 마감시간 타임라인 체크리스트 + 입고일별 D-1/D-2 발주 회사 캘린더 -->
<div class="doc-header">
  <div class="doc-title">
    <h1>(주)GFS ${esc(modeTitle)}</h1>
    <div class="sub">
      기준 발주일: <strong>${esc(orderDate)} (${dayChar})</strong> · 주간 범위: ${shortDate(weekStart)}(월)~${shortDate(weekEnd)}(토) · 전략: ${esc(strategyLabel)} · 출력시각: ${esc(new Date().toLocaleString('ko-KR'))}
    </div>
  </div>
  <table class="approval-box">
    <thead>
      <tr>
        <th rowspan="2" style="width:24px;padding:2px 4px;">결<br/>재</th>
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

<div class="rule-box">
  <strong>적용 발주·분할 원칙:</strong>
  ① <strong>거래처 리드타임(D-1/D-2) &amp; 납품요일</strong> 100% 준수 &nbsp;|&nbsp;
  ② <strong>"당일 입고 = 익일 사용" 오후 입고 결품방지 하한선 (+1.5일)</strong> 전 차수 적용 &nbsp;|&nbsp;
  ③ <strong>과거 30일 P80 + 창고 한도(냉장 350b/냉동 250b/상온 350b)</strong> 자동 분할 (총합 100% 불변)
</div>

<h2>🕒 1. ${shortDate(orderDate)}(${dayChar}) 발주 마감시간 타임라인 체크리스트 <span class="pill">총 ${todayDeadlineList.length}개 거래처 · ${todayOrderItems.length}품목 · ${fmt(todayTotalBoxes)}박스 · ${fmt(todayTotalAmount)}원</span></h2>
<div class="timeline-grid">
  ${Array.from(deadlineBuckets.entries())
    .map(([bTitle, list]) => {
      const bBoxes = list.reduce((s, x) => s + x.boxes, 0);
      const isUrgent = list.some((x) => x.deadlineHour < 13);
      return `<div class="tl-card">
        <div class="tl-head ${isUrgent ? 'urgent' : ''}">
          <span>${esc(bTitle)} (${list.length}개사)</span>
          <span>${fmt(bBoxes)}b</span>
        </div>
        <div class="tl-body">
          ${list
            .map(
              (e) => `<div class="tl-item">
                <span>
                  <span class="chk"></span>
                  <strong>${esc(e.supplier)}</strong>
                  <span class="muted">${esc(e.channel)} · ${esc(e.leadLabel)}</span>
                  ${e.hasCritical ? '<span class="crit-tag">긴급</span>' : ''}
                  ${e.hasSplit ? '<span class="badge b-cold">분할</span>' : ''}
                </span>
                <span class="bold" style="white-space:nowrap;">${fmt(e.boxes)}b <span class="muted">(${e.itemCount})</span></span>
              </div>`
            )
            .join('')}
        </div>
      </div>`;
    })
    .join('')}
</div>

<h2>📅 2. 입고일별 D-1 / D-2 발주 회사 캘린더 <span class="pill">입고일 기준 어느 날 발주한 회사가 들어오는지 한눈에 확인</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:76px;">입고예정일</th>
      <th style="width:48px;">구분</th>
      <th style="width:68px;">발주 넣는 날</th>
      <th>입고 예정 거래처 (납품패턴 · 마감 · 예상 박스)</th>
      <th style="width:52px;">소계</th>
    </tr>
  </thead>
  <tbody>
    ${sortedArrivalDates
      .map((arrYmd) => {
        const dayData = arrivalCalendar.get(arrYmd)!;
        const d1List = Array.from(dayData.d1.values()).sort((a, b) => b.boxes - a.boxes);
        const d2List = Array.from(dayData.d2.values()).sort((a, b) => b.boxes - a.boxes);
        const arrDow = getWeekdayCharYmd(arrYmd);
        const rowsHtml: string[] = [];
        const totalRowsForDate = (d1List.length > 0 ? 1 : 0) + (d2List.length > 0 ? 1 : 0);

        if (d1List.length > 0) {
          const sum1 = d1List.reduce((s, x) => s + x.boxes, 0);
          const orderDows = Array.from(new Set(d1List.map((x) => `${shortDate(x.orderDateYmd)}(${x.orderDow})`))).join(', ');
          rowsHtml.push(`<tr>
            <td class="ctr bold" rowspan="${totalRowsForDate}" style="background:#f8fafc;">${shortDate(arrYmd)} (${arrDow})<br/><span class="muted">총 ${fmt(sum1 + d2List.reduce((s, x) => s + x.boxes, 0))}b</span></td>
            <td class="ctr"><span class="badge b-d1">D-1</span></td>
            <td class="ctr bold">${esc(orderDows)}</td>
            <td>${d1List
              .map(
                (x) =>
                  `<span class="cal-chip ${x.isSplitLeg ? 'split' : ''}"><strong>${esc(x.supplier)}</strong> <span class="muted">(${esc(patternLabel(x.pattern))})</span> <strong>${fmt(x.boxes)}b</strong></span>`
              )
              .join('')}</td>
            <td class="num bold">${fmt(sum1)}b</td>
          </tr>`);
        }
        if (d2List.length > 0) {
          const sum2 = d2List.reduce((s, x) => s + x.boxes, 0);
          const orderDows = Array.from(new Set(d2List.map((x) => `${shortDate(x.orderDateYmd)}(${x.orderDow})`))).join(', ');
          rowsHtml.push(`<tr>
            ${d1List.length === 0 ? `<td class="ctr bold" style="background:#f8fafc;">${shortDate(arrYmd)} (${arrDow})<br/><span class="muted">총 ${fmt(sum2)}b</span></td>` : ''}
            <td class="ctr"><span class="badge b-d2">D-2</span></td>
            <td class="ctr bold">${esc(orderDows)}</td>
            <td>${d2List
              .map(
                (x) =>
                  `<span class="cal-chip ${x.isSplitLeg ? 'split' : ''}"><strong>${esc(x.supplier)}</strong> <span class="muted">(${esc(patternLabel(x.pattern))}${x.isSplitLeg ? '·분할' : ''})</span> <strong>${fmt(x.boxes)}b</strong></span>`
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

<!-- PAGE 2: 거래처별 D-1/D-2 · 입고요일 ↔ 발주요일 매칭 일람표 -->
<div class="page-break"></div>
<h2>🏢 3. 거래처별 D-1/D-2 · 입고요일 ↔ 발주요일 매칭 일람표 <span class="pill">이번 주 발주대상 ${supplierMasterRows.length}개사 전체</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:24px;">No</th>
      <th>거래처명</th>
      <th style="width:42px;">리드타임</th>
      <th style="width:76px;">입고(납품)요일</th>
      <th style="width:128px;">발주 넣는 요일</th>
      <th style="width:92px;">발주채널 · 마감</th>
      <th style="width:36px;">품목</th>
      <th style="width:32px;">월</th>
      <th style="width:32px;">화</th>
      <th style="width:32px;">수</th>
      <th style="width:32px;">목</th>
      <th style="width:32px;">금</th>
      <th style="width:46px;">주간합</th>
      <th style="width:72px;">주간 예상금액</th>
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

<!-- PAGE 3: KPI 요약 + 매트릭스 + 창고 부하 + 긴급 결품 -->
<div class="page-break"></div>
<div class="kpi-grid">
  <div class="kpi">
    <div class="label">전체 점검 품목</div>
    <div class="val">${fmt(items.length)}개</div>
    <div class="desc">BOM 활성 ${fmt(activeUsageRows)}개 · 비활성 ${fmt(items.length - activeUsageRows)}개</div>
  </div>
  <div class="kpi accent">
    <div class="label">${shortDate(orderDate)}(${dayChar}) 오늘 발주</div>
    <div class="val">${fmt(todayOrderItems.length)}개 · ${fmt(todayTotalBoxes)}b</div>
    <div class="desc">예상금액 ${fmt(todayTotalAmount)}원</div>
  </div>
  <div class="kpi accent">
    <div class="label">주간 전체 (월~토)</div>
    <div class="val">${fmt(weekOrderItems.length)}개 · ${fmt(weekTotalBoxes)}b</div>
    <div class="desc">예상금액 ${fmt(weekTotalAmount)}원</div>
  </div>
  <div class="kpi">
    <div class="label">자동 분할입고</div>
    <div class="val">${fmt(splitItemCount)}건 (${fmt(shiftedBoxesTotal)}b 분산)</div>
    <div class="desc">창고 한도 초과일: ${overCapDateCount}일</div>
  </div>
  <div class="kpi danger">
    <div class="label">결품 초임박 (&lt;1.5일)</div>
    <div class="val">${fmt(criticalItems.length)}개 품목</div>
    <div class="desc">미입고 0 · 최우선 발주 필수</div>
  </div>
</div>

<div class="two-col">
  <div>
    <h2>📊 4. 리드타임 × 납품패턴별 집계 <span class="pill">전품목 ${fmt(items.length)}개</span></h2>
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
    <h2>🧊 5. ${shortDate(orderDate)}(${dayChar}) 발주분 입고일별 창고 부하 <span class="pill">분할 후 기준</span></h2>
    <table>
      <thead>
        <tr>
          <th>입고예정일</th>
          <th>냉장 (한도 350b)</th>
          <th>냉동 (한도 250b)</th>
          <th>상온 (한도 350b)</th>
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
  </div>
</div>

${
  criticalItems.length > 0
    ? `<h2>🚨 6. 결품 초임박 긴급 발주 품목 (재고 1.5일 미만 · 미입고 0) <span class="pill">${criticalItems.length}개 품목 · 최우선 확인</span></h2>
<table>
  <thead>
    <tr>
      <th style="width:22px;">No</th>
      <th style="width:36px;">리드</th>
      <th style="width:58px;">패턴</th>
      <th style="width:30px;">보관</th>
      <th>품목명</th>
      <th style="width:92px;">거래처</th>
      <th style="width:42px;">가용재고</th>
      <th style="width:38px;">일소모</th>
      <th style="width:38px;">버팀일</th>
      <th style="width:36px;">${dayChar}발주</th>
      <th style="width:40px;">주간합</th>
      <th style="width:52px;">1차입고</th>
      <th style="width:46px;">확인</th>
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

<!-- SECTION 4: 발주 품목 상세 -->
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
      <th style="width:22px;">No</th>
      <th style="width:30px;">보관</th>
      <th>품목명</th>
      <th style="width:88px;">거래처</th>
      <th style="width:42px;">가용재고</th>
      <th style="width:36px;">기발주</th>
      <th style="width:38px;">일소모</th>
      <th style="width:34px;">버팀</th>
      <th style="width:30px;">목표</th>
      ${
        mode === 'today'
          ? `<th style="width:44px;">${dayChar}발주</th><th style="width:44px;">수정(b)</th>`
          : `<th style="width:24px;">월</th><th style="width:24px;">화</th><th style="width:24px;">수</th><th style="width:24px;">목</th><th style="width:24px;">금</th><th style="width:36px;">주간합</th>`
      }
      <th style="width:60px;">예상금액</th>
      <th style="width:150px;">입고·분할 근거</th>
      <th style="width:28px;">확인</th>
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
      <td class="num">${fmtDec(it.stockDays, 1)}일</td>
      <td class="num">${it.targetDays}일</td>
      ${
        mode === 'today'
          ? `<td class="num day-hi">${fmt(it.dayQty)}b</td><td class="ctr"></td>`
          : `${[0, 1, 2, 3, 4]
              .map((i) => `<td class="num ${it.week[i] > 0 ? 'day-hi' : 'zero-cell'}">${it.week[i] || '-'}</td>`)
              .join('')}<td class="num bold">${fmt(it.weekTotal)}b</td>`
      }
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
<!-- SECTION 5: 재고 충분 / 미발주 전 품목 -->
<div class="page-break"></div>
<h2>✅ 8. 재고 충분 · 미발주 전 품목 점검 내역 <span class="pill">총 ${zeroItems.length}개 품목 (전수 확인 완료)</span></h2>
<table class="small-table">
  <thead>
    <tr>
      <th style="width:24px;">No</th>
      <th style="width:32px;">리드</th>
      <th style="width:52px;">패턴</th>
      <th style="width:28px;">보관</th>
      <th>품목명</th>
      <th style="width:92px;">거래처</th>
      <th style="width:44px;">가용재고</th>
      <th style="width:40px;">기발주</th>
      <th style="width:40px;">일소모</th>
      <th style="width:36px;">버팀일</th>
      <th style="width:32px;">목표일</th>
      <th style="width:160px;">미발주 사유</th>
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
