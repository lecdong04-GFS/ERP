'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { BriefingRowSource } from '@/components/purchase/modals/ExpectedOrderBriefingPanel';
import {
  addDaysYmd,
  calcExpectedDeliveryInfo,
  formatLeadCycleLabel,
  getScheduledExclusion,
  getWeekdayCharYmd,
  type SheetRowInput,
} from '@/lib/gfs/orderCalc';
import {
  buildOrderMethodGuide,
  getCutoffBadgeState,
  resolveOrderMethodInfo,
  type ResolvedOrderMethod,
} from '@/lib/gfs/orderMethodHelper';
import {
  evaluateSupplierMoq,
  resolveSupplierMoqRule,
  type SupplierMoqConfig,
  type SupplierMoqEvaluation,
} from '@/lib/gfs/supplierMoq';

const KOREAN_HOLIDAYS: Record<string, string> = {
  '2026-12-25': '성탄절',
  '2027-01-01': '신정',
  '2027-02-06': '설 연휴',
  '2027-02-07': '설날',
  '2027-02-08': '설 연휴',
  '2027-03-01': '삼일절',
  '2027-05-05': '어린이날',
  '2027-05-13': '부처님오신날',
  '2027-06-06': '현충일',
  '2027-08-15': '광복절',
  '2027-09-14': '추석 연휴',
  '2027-09-15': '추석',
  '2027-09-16': '추석 연휴',
  '2027-10-03': '개천절',
  '2027-10-09': '한글날',
  '2027-12-25': '성탄절',
};

function findHolidayInRange(startYmd: string, endYmd: string): { date: string; name: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(endYmd)) return null;
  let cur = startYmd;
  for (let i = 0; i < 6 && cur <= endYmd; i++) {
    if (KOREAN_HOLIDAYS[cur]) {
      return { date: cur, name: KOREAN_HOLIDAYS[cur] };
    }
    cur = addDaysYmd(cur, 1);
  }
  return null;
}

type CardTone = 'urgent' | 'check' | 'confirmed' | 'pass';
type EasyFilter = 'action' | 'urgent' | 'overdue' | 'all';

interface DispatchRecord {
  done: boolean;
  at?: string;
}

interface SupplierCardData {
  supplier: string;
  info: ResolvedOrderMethod;
  cutoffMinutes: number | null;
  cutoffBadge: ReturnType<typeof getCutoffBadgeState>;
  expectedDeliveryYmd: string;
  holidayHit: { date: string; name: string } | null;
  items: BriefingRowSource[];
  orderItems: BriefingRowSource[];
  confirmedItems: BriefingRowSource[];
  totalBoxes: number;
  totalAmount: number;
  tone: CardTone;
  headline: string;
  warnings: string[];
  dispatched: boolean;
  dispatchedAt?: string;
  moqEval: SupplierMoqEvaluation | null;
  moqFillCandidates: BriefingRowSource[];
}

export interface EasyOrderBoardProps {
  currentDayDate: string;
  nowKstMinutes: number;
  items: BriefingRowSource[];
  moqConfig?: SupplierMoqConfig | null;
  onOpenMoqModal?: () => void;
  onChangeBoxes: (rowId: number, nextBoxes: number) => void;
  onOpenSupplierSheet: (supplier: string) => void;
  onOpenOrderGuide: (supplier: string, info: ResolvedOrderMethod, partnerEmail?: string) => void;
  onOpenSimulation: (row: SheetRowInput) => void;
  onOpenChangeoverBoard?: () => void;
}

function formatWonCompact(v: number): string {
  const n = Math.round(v || 0);
  if (n >= 10000) return `${Math.round(n / 1000) / 10}만`;
  return n.toLocaleString();
}

function getStorageKey(dateYmd: string): string {
  return `gfs_easy_dispatch_done_v1:${dateYmd}`;
}

export const EasyOrderBoard: React.FC<EasyOrderBoardProps> = ({
  currentDayDate,
  nowKstMinutes,
  items,
  moqConfig,
  onOpenMoqModal,
  onChangeBoxes,
  onOpenSupplierSheet,
  onOpenOrderGuide,
  onOpenSimulation,
  onOpenChangeoverBoard,
}) => {
  const [filter, setFilter] = useState<EasyFilter>('action');
  const [keyword, setKeyword] = useState('');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [copiedSupplier, setCopiedSupplier] = useState<string | null>(null);
  const [dispatchMap, setDispatchMap] = useState<Record<string, DispatchRecord>>({});

  // 날짜별 '실제 발송 완료' 체크 상태 로드 (DB 스키마 변경 없이 즉시 영속화)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(getStorageKey(currentDayDate));
      setDispatchMap(raw ? (JSON.parse(raw) as Record<string, DispatchRecord>) : {});
    } catch {
      setDispatchMap({});
    }
  }, [currentDayDate]);

  const toggleDispatched = (supplier: string) => {
    setDispatchMap((prev) => {
      const wasDone = Boolean(prev[supplier]?.done);
      const next = { ...prev };
      if (wasDone) {
        delete next[supplier];
      } else {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        next[supplier] = { done: true, at: `${hh}:${mm}` };
      }
      try {
        window.localStorage.setItem(getStorageKey(currentDayDate), JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const resetAllDispatched = () => {
    if (!confirm(`${currentDayDate} 발송 완료 체크를 모두 초기화할까요?\n(저장된 발주서 PO는 삭제되지 않습니다.)`)) {
      return;
    }
    setDispatchMap({});
    try {
      window.localStorage.removeItem(getStorageKey(currentDayDate));
    } catch {
      // ignore
    }
  };

  const cards = useMemo<SupplierCardData[]>(() => {
    const bySupplier = new Map<string, BriefingRowSource[]>();
    for (const src of items) {
      const r = src.row;
      if (r.isSurveyCanonical === false) continue;
      if (r.isDormant || r.isReplaced) continue;
      if (['삭제', '단종', '발주제외'].includes(String(r.status || ''))) continue;
      const key = (r.supplier || r.vendor || '기타').trim();
      const arr = bySupplier.get(key) || [];
      arr.push(src);
      bySupplier.set(key, arr);
    }

    const list: SupplierCardData[] = [];
    for (const [supplier, srcList] of bySupplier.entries()) {
      const first = srcList[0].row;
      const info = resolveOrderMethodInfo({
        orderMethod: first.orderMethod,
        supplier,
        warehouse: first.warehouse,
        productName: first.name,
        partnerRemark: first.partnerRemark,
        partnerTel: first.partnerTel,
        partnerEmail: first.partnerEmail,
        partnerContact: first.partnerContact,
      });

      const orderItems = srcList.filter((s) => s.dayQty > 0);
      const confirmedItems = srcList.filter((s) => s.isConfirmedToday);
      const totalBoxes = orderItems.reduce((sum, s) => sum + s.dayQty, 0);
      const totalAmount = orderItems.reduce((sum, s) => sum + Math.round(s.dayQty * s.boxPrice), 0);

      const expectedInfo = calcExpectedDeliveryInfo({
        orderDate: currentDayDate,
        partnerLeadTime: first.leadDays,
        orderCycle: first.orderCycle,
      });
      const expectedDeliveryYmd = expectedInfo.expectedDate || currentDayDate;
      const holidayHit = findHolidayInRange(currentDayDate, expectedDeliveryYmd);

      const getStockDays = (r: SheetRowInput): number => {
        if ((r.dailyUsage || 0) <= 0) return 99;
        const tot = Math.max(
          0,
          (r.currentStock || 0) + (r.incoming || 0) - (Number(r.consumedSinceSnap) || 0)
        );
        return tot / r.dailyUsage;
      };

      const hasShortage = orderItems.some(
        (s) => (s.sim?.shortageCount || 0) > 0 || (s.row.dailyUsage > 0 && getStockDays(s.row) < 2.0)
      );
      const earliestShortDate = orderItems
        .map((s) => s.sim?.firstShortageDate || '')
        .filter(Boolean)
        .sort()[0];

      const warnings: string[] = [];
      const changeoverCount = orderItems.filter((s) => Boolean(s.row.changeover)).length;
      const overCapCount = orderItems.filter((s) => {
        const co = s.row.changeover;
        return (
          co &&
          (co.bucket === 'delete_exclusive' || co.bucket === 'renewal_phaseout') &&
          co.maxBoxesToCutoff !== null &&
          co.maxBoxesToCutoff !== undefined &&
          s.dayQty > co.maxBoxesToCutoff
        );
      }).length;
      const zeroPriceCount = orderItems.filter(
        (s) => (s.row.bagPrice || 0) <= 0 && s.boxPrice <= 0
      ).length;
      const spikeCount = orderItems.filter(
        (s) =>
          (s.row.historicalMaxBoxes || 0) >= 2 &&
          s.dayQty > (s.row.historicalMaxBoxes || 0) * 2
      ).length;
      const hasOverlapPending = orderItems.some((s) => (s.row.pendingBoxes || 0) > 0);

      if (overCapCount > 0) warnings.push(`단종상한 초과 ${overCapCount}건`);
      else if (changeoverCount > 0) warnings.push(`단종·리뉴얼 ${changeoverCount}건`);
      if (zeroPriceCount > 0) warnings.push(`단가 미등록 ${zeroPriceCount}건`);
      if (spikeCount > 0) warnings.push(`평소 2배↑ ${spikeCount}건`);
      if (hasOverlapPending) warnings.push('기발주 중복확인');
      if (holidayHit && (orderItems.length > 0 || confirmedItems.length > 0)) {
        warnings.push(`${holidayHit.date.slice(5)} ${holidayHit.name} 납기확인`);
      }

      let tone: CardTone = 'pass';
      let headline = '';
      if (orderItems.length === 0 && confirmedItems.length > 0) {
        tone = 'confirmed';
        headline = `오늘 발주서 ${confirmedItems.length}건 저장됨 — 실제 전송만 확인하세요`;
      } else if (orderItems.length === 0) {
        tone = 'pass';
        headline = '오늘은 안 시켜도 됩니다 (재고 여유 또는 비발주 요일)';
      } else if (hasShortage) {
        tone = 'urgent';
        headline = earliestShortDate
          ? `안 시키면 ${earliestShortDate.slice(5)} 결품 예상 → ${totalBoxes}박스 권장`
          : `재고 2일 미만 임박 → 오늘 ${totalBoxes}박스 꼭 발주하세요`;
      } else if (warnings.length > 0) {
        tone = 'check';
        headline = `확인 후 발주 권장 (${warnings[0]}) · ${totalBoxes}박스`;
      } else {
        tone = 'check';
        headline = `오늘 ${totalBoxes}박스 발주 권장 (${formatWonCompact(totalAmount)}원)`;
      }

      const disp = dispatchMap[supplier];
      const isEffectivelyDone = Boolean(disp?.done);
      const cutoffBadge = getCutoffBadgeState(info.cutoffMinutes, nowKstMinutes, isEffectivelyDone);

      // 비차단(Non-blocking) 거래처 권장 물량·차량 한도 평가 (설정된 업체에만 노출)
      const matchedRule = resolveSupplierMoqRule(supplier, moqConfig);
      const isCutoffImminent = cutoffBadge.kind === 'overdue' || cutoffBadge.kind === 'urgent';
      const moqEval =
        matchedRule && (orderItems.length > 0 || confirmedItems.length > 0)
          ? evaluateSupplierMoq({
              ruleKey: matchedRule.key,
              rule: matchedRule.rule,
              totalBoxes,
              totalAmount,
              hasUrgentShortage: hasShortage,
              isCutoffImminent,
            })
          : null;

      // 여유 물량 채우기 후보: 단종·리뉴얼·휴면·대체·냉장신선품 자동 제외
      const moqFillCandidates =
        moqEval &&
        (moqEval.status === 'under_boxes' ||
          moqEval.status === 'under_amount' ||
          moqEval.status === 'under_both')
          ? srcList.filter((s) => {
              const r = s.row;
              if (s.dayQty > 0 || s.isConfirmedToday) return false;
              if (r.isDormant || r.isReplaced || r.changeover) return false;
              if ((r.warehouse || '').includes('냉장')) return false;
              return s.nextDayAutoQty > 0;
            })
          : [];

      list.push({
        supplier,
        info,
        cutoffMinutes: info.cutoffMinutes,
        cutoffBadge,
        expectedDeliveryYmd,
        holidayHit,
        items: srcList,
        orderItems,
        confirmedItems,
        totalBoxes,
        totalAmount,
        tone,
        headline,
        warnings,
        dispatched: isEffectivelyDone,
        dispatchedAt: disp?.at,
        moqEval,
        moqFillCandidates,
      });
    }

    // 1) 미완료 우선, 2) 마감 시각 빠른 순(11시→12시→13시→14시→16시), 3) 긴급도 순
    const toneOrder: Record<CardTone, number> = { urgent: 0, check: 1, confirmed: 2, pass: 3 };
    list.sort((a, b) => {
      if (a.dispatched !== b.dispatched) return a.dispatched ? 1 : -1;
      const aActive = a.tone !== 'pass';
      const bActive = b.tone !== 'pass';
      if (aActive !== bActive) return aActive ? -1 : 1;
      const ac = a.cutoffMinutes ?? 9999;
      const bc = b.cutoffMinutes ?? 9999;
      if (ac !== bc) return ac - bc;
      if (toneOrder[a.tone] !== toneOrder[b.tone]) return toneOrder[a.tone] - toneOrder[b.tone];
      return b.totalAmount - a.totalAmount;
    });

    return list;
  }, [items, currentDayDate, nowKstMinutes, dispatchMap, moqConfig]);

  const stats = useMemo(() => {
    const actionable = cards.filter((c) => c.tone !== 'pass');
    const doneCount = actionable.filter((c) => c.dispatched).length;
    const urgentCount = actionable.filter((c) => !c.dispatched && c.tone === 'urgent').length;
    const overdueCount = actionable.filter(
      (c) => !c.dispatched && (c.cutoffBadge.kind === 'overdue' || c.cutoffBadge.kind === 'urgent')
    ).length;
    const pendingBoxesTotal = actionable
      .filter((c) => !c.dispatched)
      .reduce((s, c) => s + c.totalBoxes, 0);
    const pct = actionable.length > 0 ? Math.round((doneCount / actionable.length) * 100) : 100;
    return { total: actionable.length, doneCount, urgentCount, overdueCount, pendingBoxesTotal, pct };
  }, [cards]);

  const visibleCards = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return cards.filter((c) => {
      if (q) {
        const hitSupplier = c.supplier.toLowerCase().includes(q);
        const hitItem = c.items.some((s) => s.row.name.toLowerCase().includes(q));
        if (!hitSupplier && !hitItem) return false;
      }
      if (filter === 'action') return c.tone !== 'pass';
      if (filter === 'urgent') return c.tone === 'urgent' && !c.dispatched;
      if (filter === 'overdue') {
        return (
          !c.dispatched &&
          c.tone !== 'pass' &&
          (c.cutoffBadge.kind === 'overdue' || c.cutoffBadge.kind === 'urgent')
        );
      }
      return true;
    });
  }, [cards, filter, keyword]);

  const handleCopyCard = async (card: SupplierCardData) => {
    const targetList = card.orderItems.length > 0 ? card.orderItems : card.confirmedItems;
    const guide = buildOrderMethodGuide({
      info: card.info,
      supplier: card.supplier,
      orderDate: currentDayDate,
      items: targetList.map((s) => ({
        name: s.row.name,
        boxes: s.dayQty,
        packUnit: s.row.packUnit,
        deliveryDate: card.expectedDeliveryYmd,
      })),
    });
    try {
      await navigator.clipboard.writeText(guide.copyText);
      setCopiedSupplier(card.supplier);
      window.setTimeout(() => {
        setCopiedSupplier((cur) => (cur === card.supplier ? null : cur));
      }, 1800);
    } catch {
      alert('클립보드 복사에 실패했습니다. [발주 안내] 버튼을 눌러 직접 복사해주세요.');
    }
  };

  return (
    <div className="space-y-3">
      {/* 1) 오늘 발주 진행률 & 3초 안내 카드 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-black text-blue-700 border border-blue-200">
                <Sparkles className="w-3 h-3" /> 간편 발주
              </span>
              <h2 className="text-[16px] font-black text-slate-900">
                {currentDayDate} ({getWeekdayCharYmd(currentDayDate)}) 마감시간순 발주 체크리스트
              </h2>
            </div>
            <p className="mt-1 text-[12.5px] text-slate-600">
              위에서 아래로 <strong>① 품목/수량 확인 → ② 문구 복사·전송 → ③ 발송 완료 체크</strong> 순서로 진행하면 누락 없이 끝납니다.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[11px] font-bold text-slate-500">오늘 발송 완료</div>
              <div className="text-[20px] font-black font-mono text-slate-900 leading-tight">
                {stats.doneCount} <span className="text-slate-400 text-[14px]">/ {stats.total}</span>
                <span className="ml-1.5 text-[13px] text-blue-600">({stats.pct}%)</span>
              </div>
            </div>
            {stats.doneCount > 0 && (
              <button
                type="button"
                onClick={resetAllDispatched}
                className="p-2 rounded-xl border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition cursor-pointer"
                title="발송 완료 체크 초기화"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* 진행률 바 */}
        <div className="mt-3 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all duration-300"
            style={{ width: `${stats.pct}%` }}
          />
        </div>

        {/* 필터 · 검색 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'action', label: `발주 대상`, count: stats.total },
                { id: 'urgent', label: `🚨 오늘 필수`, count: stats.urgentCount },
                { id: 'overdue', label: `⏰ 마감 임박·지남`, count: stats.overdueCount },
                { id: 'all', label: `전체 거래처`, count: cards.length },
              ] as Array<{ id: EasyFilter; label: string; count: number }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[12px] font-bold border transition cursor-pointer whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.2 rounded-full ${
                    filter === tab.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="거래처 · 품명 검색..."
                className="w-full h-8 pl-8 pr-2.5 rounded-xl border border-slate-200 bg-slate-50 text-[12.5px] focus:bg-white focus:border-blue-400 focus:outline-none"
              />
            </div>
            {onOpenMoqModal && (
              <button
                type="button"
                onClick={onOpenMoqModal}
                className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-bold text-slate-600 cursor-pointer whitespace-nowrap"
                title="거래처별 최소 권장 박스·금액·차량 한도 설정 (발주 차단 없음)"
              >
                물량 기준
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2) 마감시간순 거래처 카드 리스트 */}
      {visibleCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-[13.5px] text-slate-500 font-medium">
          현재 조건에 해당하는 거래처가 없습니다.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleCards.map((card) => {
            const defaultExpanded = !card.dispatched && card.tone === 'urgent';
            const isExpanded =
              expandedMap[card.supplier] !== undefined
                ? expandedMap[card.supplier]
                : defaultExpanded;

            const toneBorder = card.dispatched
              ? 'border-emerald-200 bg-emerald-50/40'
              : card.tone === 'urgent'
              ? 'border-rose-300 bg-white'
              : card.tone === 'check'
              ? 'border-amber-200 bg-white'
              : card.tone === 'confirmed'
              ? 'border-sky-200 bg-white'
              : 'border-slate-200 bg-slate-50/60';

            const signalBadge = card.dispatched
              ? { cls: 'bg-emerald-600 text-white', text: `발송 완료${card.dispatchedAt ? ` (${card.dispatchedAt})` : ''}` }
              : card.tone === 'urgent'
              ? { cls: 'bg-rose-600 text-white', text: '오늘 필수' }
              : card.tone === 'confirmed'
              ? { cls: 'bg-sky-600 text-white', text: '전표 저장됨' }
              : card.tone === 'check'
              ? { cls: 'bg-amber-100 text-amber-900 border border-amber-300', text: '확인 후 발주' }
              : { cls: 'bg-slate-200 text-slate-600', text: '패스 가능' };

            const displayItems =
              card.orderItems.length > 0
                ? card.orderItems
                : card.confirmedItems.length > 0
                ? card.confirmedItems
                : card.items.slice(0, 8);

            return (
              <div
                key={card.supplier}
                className={`rounded-2xl border shadow-2xs transition ${toneBorder}`}
              >
                {/* 카드 헤더 */}
                <div className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* 마감 시각 뱃지 */}
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[12px] font-black font-mono border ${
                          card.dispatched
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : card.cutoffBadge.kind === 'overdue'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : card.cutoffBadge.kind === 'urgent'
                            ? 'bg-orange-100 text-orange-800 border-orange-300'
                            : 'bg-slate-900 text-white border-slate-900'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {card.info.cutoffTime ? `${card.info.cutoffTime} 마감` : '마감 미지정'}
                      </span>

                      {!card.dispatched && card.cutoffBadge.label && (
                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-full ${
                            card.cutoffBadge.kind === 'overdue'
                              ? 'bg-rose-600 text-white'
                              : 'bg-orange-500 text-white'
                          }`}
                        >
                          {card.cutoffBadge.label}
                        </span>
                      )}

                      <span className="text-[11.5px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                        {card.info.channelLabel}
                      </span>

                      <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${signalBadge.cls}`}>
                        {signalBadge.text}
                      </span>

                      <span className="text-[16px] font-black text-slate-900 ml-0.5">
                        {card.supplier}
                      </span>

                      <span className="text-[12px] font-bold text-slate-500">
                        입고예정 {card.expectedDeliveryYmd.slice(5)} ({getWeekdayCharYmd(card.expectedDeliveryYmd)})
                      </span>
                    </div>

                    {/* 1줄 한국어 판단 문장 */}
                    <div
                      className={`text-[13px] font-bold ${
                        card.dispatched
                          ? 'text-emerald-800'
                          : card.tone === 'urgent'
                          ? 'text-rose-700'
                          : card.tone === 'confirmed'
                          ? 'text-sky-800'
                          : card.tone === 'check'
                          ? 'text-slate-800'
                          : 'text-slate-500'
                      }`}
                    >
                      {card.headline}
                      {card.totalAmount > 0 && !card.dispatched && (
                        <span className="ml-2 font-mono text-slate-500 text-[12px]">
                          (약 ₩{Math.round(card.totalAmount).toLocaleString()})
                        </span>
                      )}
                    </div>

                    {/* 고정 주의사항 + 비차단 물량기준 칩 + 자동 안전 경고 칩 */}
                    {(card.info.note || card.moqEval || card.warnings.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {card.moqEval && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border ${
                              card.moqEval.status === 'ok'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : card.moqEval.status === 'over_max'
                                ? 'bg-amber-50 text-amber-900 border-amber-300'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                            title={`${card.moqEval.detailLabel} (참고용 — 발주를 막지 않습니다)`}
                          >
                            <span>{card.moqEval.shortLabel}</span>
                            {card.moqEval.orderFirst && card.moqEval.status !== 'ok' && (
                              <span className="text-rose-700 font-black">· 긴급·마감 우선</span>
                            )}
                            {card.moqEval.canSuggestDefer && (
                              <span className="text-slate-500 font-semibold">· 여유시 이월 가능</span>
                            )}
                          </span>
                        )}
                        {card.moqFillCandidates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              for (const cand of card.moqFillCandidates) {
                                onChangeBoxes(cand.row.id, cand.nextDayAutoQty);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer transition"
                            title="단종·리뉴얼·냉장신선품을 제외한 내일 예정 품목만 오늘 발주에 합칩니다 (선택 사항)"
                          >
                            내일분 +{card.moqFillCandidates.reduce((s, c) => s + c.nextDayAutoQty, 0)}b 합쳐 채우기
                          </button>
                        )}
                        {card.info.note && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-semibold">
                            💡 {card.info.note}
                          </span>
                        )}
                        {card.warnings.map((w) => (
                          <span
                            key={w}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border ${
                              w.includes('초과') || w.includes('2배')
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {w}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 우측 3대 액션 버튼 */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(card.orderItems.length > 0 || card.confirmedItems.length > 0) && (
                      <button
                        type="button"
                        onClick={() => handleCopyCard(card)}
                        className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[12.5px] font-bold border transition cursor-pointer whitespace-nowrap ${
                          copiedSupplier === card.supplier
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
                        }`}
                        title="카톡·발주고에 바로 붙여넣을 문구 복사"
                      >
                        {copiedSupplier === card.supplier ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> 복사됨!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" /> 문구 복사
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onOpenOrderGuide(card.supplier, card.info, card.items[0]?.row.partnerEmail)
                      }
                      className="inline-flex items-center gap-1 h-9 px-3 rounded-xl text-[12.5px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> 발주 안내
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleDispatched(card.supplier)}
                      className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-[12.5px] font-black border transition cursor-pointer whitespace-nowrap ${
                        card.dispatched
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                          : 'bg-slate-900 hover:bg-blue-700 text-white border-slate-900 hover:border-blue-700'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {card.dispatched ? '완료 해제' : '발송 완료'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedMap((prev) => ({ ...prev, [card.supplier]: !isExpanded }))
                      }
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
                      title={isExpanded ? '품목 접기' : '품목 펼치기'}
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* 확장 품목 리스트 */}
                {isExpanded && (
                  <div className="border-t border-slate-200/80 px-3.5 pb-3 pt-2 bg-white/70 rounded-b-2xl">
                    <div className="divide-y divide-slate-100">
                      {displayItems.map((src) => {
                        const r = src.row;
                        const co = r.changeover;
                        const schedExcl = getScheduledExclusion(r.name);
                        const isOverCap = Boolean(
                          co &&
                            (co.bucket === 'delete_exclusive' || co.bucket === 'renewal_phaseout') &&
                            co.maxBoxesToCutoff !== null &&
                            co.maxBoxesToCutoff !== undefined &&
                            src.dayQty > co.maxBoxesToCutoff
                        );
                        const isSpike =
                          (r.historicalMaxBoxes || 0) >= 2 &&
                          src.dayQty > (r.historicalMaxBoxes || 0) * 2;
                        const uLabel = r.unit || '봉';
                        const rawStockDays =
                          r.dailyUsage > 0
                            ? Math.max(
                                0,
                                (r.currentStock || 0) +
                                  (r.incoming || 0) -
                                  (Number(r.consumedSinceSnap) || 0)
                              ) / r.dailyUsage
                            : null;
                        const stockDays =
                          rawStockDays !== null
                            ? `${rawStockDays.toFixed(1)}일치`
                            : r.dailyUsage <= 0
                            ? '소요없음'
                            : '-';

                        return (
                          <div
                            key={r.id}
                            className="py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onOpenSimulation(r)}
                                  className="font-bold text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
                                  title="클릭하여 10일 재고 흐름 보기"
                                >
                                  {r.name}
                                </button>
                                {(() => {
                                  const cycleLabel = formatLeadCycleLabel(r.orderCycle, r.leadDays);
                                  const isMultiDay = Number(r.leadDays) >= 2 || /D-[2-9]|D-1\d/i.test(cycleLabel);
                                  return (
                                    <span
                                      className={`text-[10.5px] font-black px-1.5 py-0.2 rounded border tabular-nums ${
                                        isMultiDay
                                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      }`}
                                      title={`발주 리드타임: ${cycleLabel}`}
                                    >
                                      {cycleLabel}
                                    </span>
                                  );
                                })()}
                                {co && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenChangeoverBoard?.()}
                                    className={`text-[10.5px] font-black px-1.5 py-0.2 rounded-full border cursor-pointer ${
                                      co.bucket === 'delete_exclusive'
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : 'bg-amber-100 text-amber-900 border-amber-300'
                                    }`}
                                  >
                                    {co.label}
                                  </button>
                                )}
                                {schedExcl && (
                                  <span
                                    className="text-[10.5px] font-black px-1.5 py-0.2 rounded-full border bg-rose-100 text-rose-800 border-rose-300"
                                    title={`적용일: ${schedExcl.effectiveDate}`}
                                  >
                                    {schedExcl.label}
                                  </span>
                                )}
                                {isOverCap && (
                                  <span className="text-[10.5px] font-black px-1.5 py-0.2 rounded bg-rose-600 text-white">
                                    상한 {co?.maxBoxesToCutoff}b 초과
                                  </span>
                                )}
                                {isSpike && (
                                  <span className="text-[10.5px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                    평소 최대 {r.historicalMaxBoxes}b의 2배↑
                                  </span>
                                )}
                                {src.isConfirmedToday && (
                                  <span className="text-[10.5px] font-bold px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 border border-sky-200">
                                    PO 저장됨
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11.5px] text-slate-500 flex flex-wrap items-center gap-2">
                                <span>
                                  현재고 <strong className="font-mono text-slate-700">{(r.currentStock || 0).toLocaleString()}{uLabel}</strong> ({stockDays})
                                </span>
                                {(r.pendingBoxes || 0) > 0 && (
                                  <span className="text-emerald-700 font-semibold">
                                    기발주 {r.pendingBoxes}b 입고대기
                                  </span>
                                )}
                                {src.sim?.firstShortageDate && (
                                  <span className="text-rose-600 font-bold">
                                    {src.sim.firstShortageDate.slice(5)} 결품 예상
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* 간편 수량 스테퍼 */}
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                                <button
                                  type="button"
                                  onClick={() => onChangeBoxes(r.id, Math.max(0, src.dayQty - 1))}
                                  disabled={src.dayQty <= 0}
                                  className="w-6 h-6 rounded flex items-center justify-center text-slate-600 hover:bg-white disabled:opacity-30 cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span
                                  className={`min-w-[44px] text-center font-mono font-black text-[13px] ${
                                    isOverCap ? 'text-rose-700' : 'text-slate-900'
                                  }`}
                                >
                                  {src.dayQty}b
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onChangeBoxes(r.id, src.dayQty + 1)}
                                  className="w-6 h-6 rounded flex items-center justify-center text-slate-600 hover:bg-white cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="w-20 text-right font-mono text-[12px] font-bold text-slate-700">
                                {src.boxPrice > 0
                                  ? `₩${Math.round(src.dayQty * src.boxPrice).toLocaleString()}`
                                  : '단가미등록'}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[11.5px]">
                      <span className="text-slate-500">
                        전체 품목 {card.items.length}개 중{' '}
                        {card.orderItems.length > 0
                          ? `오늘 발주 대상 ${card.orderItems.length}개`
                          : `표시 ${displayItems.length}개`}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenSupplierSheet(card.supplier)}
                        className="text-blue-700 hover:underline font-bold cursor-pointer"
                      >
                        전체 발주시트에서 이 거래처 자세히 보기 →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
