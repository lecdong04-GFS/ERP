'use client';

import React, { useMemo, useState } from 'react';
import {
  Search,
  X,
  Plus,
  Minus,
  Copy,
  Check,
  Clock,
  Layers,
  List,
  BarChart3,
  AlertTriangle,
  PackagePlus,
} from 'lucide-react';
import {
  addDaysYmd,
  getDisplayUnit,
  getWeekdayCharYmd,
  parseLeadTimeDays,
  type SheetRowInput,
} from '@/lib/gfs/orderCalc';
import { calcBoxPrice } from '@/lib/gfs/pricing';
import type { ItemSimulationResult } from '@/lib/gfs/itemSimulation';
import {
  resolveOrderMethodInfo,
  type ResolvedOrderMethod,
} from '@/lib/gfs/orderMethodHelper';
import { matchesSearchKeyword } from '@/lib/gfs/norm';

export type BriefingTier = 'today' | 'tomorrow' | 'safe';

export interface BriefingRowSource {
  row: SheetRowInput;
  dayQty: number;
  autoDayQty: number;
  nextDayAutoQty: number;
  boxPrice: number;
  isConfirmedToday: boolean;
  sim?: ItemSimulationResult;
}

interface ComputedBriefingItem {
  src: BriefingRowSource;
  tier: BriefingTier;
  baseLeadDays: number;
  effectiveLeadDays: number;
  isPost10Delayed: boolean;
  becameShortageByCutoff: boolean;
  availBags: number;
  stockBags: number;
  incomingBags: number;
  dailyUsage: number;
  daysLeft: number;
  needUntilArrivalBags: number;
  netBagsAtArrival: number; // avail - needUntilArrival (negative = shortage)
  shortageDate: string;
  arrivalDate: string;
  recommendedBoxes: number;
  surgePct: number | null;
  orderInfo: ResolvedOrderMethod;
  packUnit: number;
}

interface Props {
  currentDayDate: string;
  items: BriefingRowSource[];
  onChangeBoxes: (rowId: number, nextBoxes: number) => void;
  onOpenSimulation: (row: SheetRowInput) => void;
  onOpenOrderSheet: () => void;
}

function fmtShortDate(ymd: string): string {
  if (!ymd || ymd.length < 10) return '-';
  const wd = getWeekdayCharYmd(ymd);
  return `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}${wd ? `(${wd})` : ''}`;
}

function fmtBags(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.abs(n) >= 100 || Number.isInteger(n)
    ? Math.round(n).toLocaleString()
    : Number(n.toFixed(1)).toLocaleString();
}

function fmtWon(amt: number): string {
  const r = Math.round(amt);
  if (r <= 0) return '₩0';
  return `₩${r.toLocaleString()}`;
}

export const ExpectedOrderBriefingPanel: React.FC<Props> = ({
  currentDayDate,
  items,
  onChangeBoxes,
  onOpenSimulation,
  onOpenOrderSheet,
}) => {
  const [activeTier, setActiveTier] = useState<BriefingTier>('today');
  const [groupMode, setGroupMode] = useState<'item' | 'supplier'>('item');
  const [post10Mode, setPost10Mode] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [copiedSupplier, setCopiedSupplier] = useState<string | null>(null);

  const computed = useMemo<ComputedBriefingItem[]>(() => {
    const out: ComputedBriefingItem[] = [];
    for (const src of items) {
      const r = src.row;
      if (r.isDormant || r.isReplaced) continue;
      const dailyUsage = Math.max(0, Number(r.dailyUsage) || 0);
      if (dailyUsage <= 0 && src.dayQty <= 0) continue;

      const packUnit = Math.max(1, Number(r.packUnit) || 1);
      const stockBags = Math.max(0, Number(r.currentStock) || 0);
      const incomingBags = Math.max(0, Number(r.incoming) || 0);
      const availBags = stockBags + incomingBags;

      const orderInfo = resolveOrderMethodInfo({
        orderMethod: r.orderMethod,
        supplier: r.supplier,
        warehouse: r.warehouse,
        productName: r.name,
      });

      const baseLeadDays = Math.max(1, Number(r.leadDays) || parseLeadTimeDays(r.orderCycle || 'D+1'));
      // 10시 마감 경과 시뮬레이션: 마감시각이 10:30 이하이거나 냉장1/냉장2 신선품목인 경우 입고 +1일 밀림
      const isEarlyCutoff =
        (orderInfo.cutoffMinutes !== null && orderInfo.cutoffMinutes <= 630) ||
        r.warehouse === '냉장1' ||
        r.warehouse === '냉장2';
      const isPost10Delayed = post10Mode && isEarlyCutoff;
      const effectiveLeadDays = isPost10Delayed ? baseLeadDays + 1 : baseLeadDays;

      const daysLeft = dailyUsage > 0 ? availBags / dailyUsage : 99;
      const needBaseBags = dailyUsage * baseLeadDays;
      const needUntilArrivalBags = dailyUsage * effectiveLeadDays;
      const netBase = availBags - needBaseBags;
      const netBagsAtArrival = availBags - needUntilArrivalBags;

      const becameShortageByCutoff = isPost10Delayed && netBase >= 0 && netBagsAtArrival < 0;

      const shortageDate =
        dailyUsage > 0 && daysLeft < 30
          ? addDaysYmd(currentDayDate, Math.floor(Math.max(0, daysLeft)))
          : '';
      const arrivalDate = addDaysYmd(currentDayDate, effectiveLeadDays);

      // 권장 박스수: 기존 자동추천이 있으면 우선, 없으면 (부족분 + 1일 안전버퍼) 기준 박스 올림
      let recommendedBoxes = src.autoDayQty > 0 ? src.autoDayQty : 0;
      if (recommendedBoxes <= 0 && netBagsAtArrival < 0) {
        const targetCoverBags = Math.abs(netBagsAtArrival) + dailyUsage * 1.0;
        recommendedBoxes = Math.max(1, Math.ceil(targetCoverBags / packUnit));
      } else if (recommendedBoxes <= 0 && src.nextDayAutoQty > 0) {
        recommendedBoxes = src.nextDayAutoQty;
      } else if (recommendedBoxes <= 0 && dailyUsage > 0) {
        recommendedBoxes = Math.max(1, Math.ceil((dailyUsage * 2) / packUnit));
      }

      // 수요급증 판정: 오늘 실시간 BOM 소요량이 기준 소진량 대비 +30% 이상
      let surgePct: number | null = null;
      const liveU = Number(r.liveBomUsage);
      const baseU = Number(r.surveyDailyUsage);
      if (Number.isFinite(liveU) && Number.isFinite(baseU) && baseU > 0.5 && liveU > baseU * 1.3) {
        surgePct = Math.round(((liveU - baseU) / baseU) * 100);
      }

      // 3단 긴급도 분류
      const simShortageSoon =
        Boolean(src.sim && src.sim.shortageCount > 0 && src.sim.firstShortageDate && src.sim.firstShortageDate <= arrivalDate);

      let tier: BriefingTier = 'safe';
      if (
        netBagsAtArrival < 0 ||
        daysLeft <= effectiveLeadDays + 0.25 ||
        simShortageSoon ||
        src.dayQty > 0 ||
        src.autoDayQty > 0
      ) {
        tier = 'today';
      } else if (
        daysLeft <= effectiveLeadDays + 2.0 ||
        src.nextDayAutoQty > 0 ||
        (src.sim && src.sim.shortageCount > 0)
      ) {
        tier = 'tomorrow';
      }

      out.push({
        src,
        tier,
        baseLeadDays,
        effectiveLeadDays,
        isPost10Delayed,
        becameShortageByCutoff,
        availBags,
        stockBags,
        incomingBags,
        dailyUsage,
        daysLeft,
        needUntilArrivalBags,
        netBagsAtArrival,
        shortageDate,
        arrivalDate,
        recommendedBoxes,
        surgePct,
        orderInfo,
        packUnit,
      });
    }

    // 정렬: 마감경과 쇼트 → 부족분 큰 순 → 버팀일 짧은 순
    out.sort((a, b) => {
      if (a.becameShortageByCutoff !== b.becameShortageByCutoff) {
        return a.becameShortageByCutoff ? -1 : 1;
      }
      if (a.netBagsAtArrival !== b.netBagsAtArrival) {
        return a.netBagsAtArrival - b.netBagsAtArrival;
      }
      return a.daysLeft - b.daysLeft;
    });
    return out;
  }, [items, currentDayDate, post10Mode]);

  const counts = useMemo(() => {
    const c = {
      today: { count: 0, boxes: 0, amount: 0, cutoffRisk: 0 },
      tomorrow: { count: 0, boxes: 0, amount: 0 },
      safe: { count: 0 },
    };
    for (const it of computed) {
      if (it.tier === 'today') {
        c.today.count += 1;
        c.today.boxes += it.src.dayQty;
        c.today.amount += it.src.dayQty * it.src.boxPrice;
        if (it.becameShortageByCutoff) c.today.cutoffRisk += 1;
      } else if (it.tier === 'tomorrow') {
        c.tomorrow.count += 1;
        c.tomorrow.boxes += it.recommendedBoxes;
        c.tomorrow.amount += it.recommendedBoxes * it.src.boxPrice;
      } else {
        c.safe.count += 1;
      }
    }
    return c;
  }, [computed]);

  // 거래처별 내일 예정 품목 맵 (합포장 힌트용)
  const tomorrowBySupplier = useMemo(() => {
    const m = new Map<string, ComputedBriefingItem[]>();
    for (const it of computed) {
      if (it.tier !== 'tomorrow') continue;
      const sup = (it.src.row.supplier || '기타').trim();
      const arr = m.get(sup) || [];
      arr.push(it);
      m.set(sup, arr);
    }
    return m;
  }, [computed]);

  const visibleItems = useMemo(() => {
    const q = search.trim();
    return computed.filter((it) => {
      if (it.tier !== activeTier) return false;
      if (!q) return true;
      return matchesSearchKeyword([it.src.row.name, it.src.row.supplier, it.src.row.warehouse], q);
    });
  }, [computed, activeTier, search]);

  const supplierGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        supplier: string;
        orderInfo: ResolvedOrderMethod;
        items: ComputedBriefingItem[];
        totalBoxes: number;
        totalAmount: number;
        tomorrowCandidates: ComputedBriefingItem[];
      }
    >();
    for (const it of visibleItems) {
      const sup = (it.src.row.supplier || '기타').trim();
      const cur = map.get(sup) || {
        supplier: sup,
        orderInfo: it.orderInfo,
        items: [],
        totalBoxes: 0,
        totalAmount: 0,
        tomorrowCandidates: activeTier === 'today' ? tomorrowBySupplier.get(sup) || [] : [],
      };
      cur.items.push(it);
      const qty = activeTier === 'today' ? it.src.dayQty : it.recommendedBoxes;
      cur.totalBoxes += qty;
      cur.totalAmount += qty * it.src.boxPrice;
      map.set(sup, cur);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ca = a.orderInfo.cutoffMinutes ?? 9999;
      const cb = b.orderInfo.cutoffMinutes ?? 9999;
      if (ca !== cb) return ca - cb;
      return b.totalAmount - a.totalAmount;
    });
  }, [visibleItems, activeTier, tomorrowBySupplier]);

  const handleCopySupplierText = (group: (typeof supplierGroups)[number]) => {
    const lines = group.items
      .filter((it) => (activeTier === 'today' ? it.src.dayQty > 0 : it.recommendedBoxes > 0))
      .map((it) => {
        const boxes = activeTier === 'today' ? it.src.dayQty : it.recommendedBoxes;
        const uLabel = getDisplayUnit(it.src.row.unit);
        return `- ${it.src.row.name} : ${boxes}박스 (${fmtBags(boxes * it.packUnit)}${uLabel}) / 입고 ${fmtShortDate(it.arrivalDate)}`;
      });
    if (lines.length === 0) return;
    const text = `[${group.supplier}] ${currentDayDate} 발주 요청\n${lines.join('\n')}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopiedSupplier(group.supplier);
      window.setTimeout(() => setCopiedSupplier(null), 1800);
    }
  };

  const renderRationaleLine = (it: ComputedBriefingItem) => {
    const shortage = it.netBagsAtArrival < 0;
    const diffAbs = Math.abs(it.netBagsAtArrival);
    const uLabel = getDisplayUnit(it.src.row.unit);
    return (
      <div className="text-[12.5px] text-slate-600 leading-snug mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="tabular-nums">
          가용 <strong className="text-slate-900">{fmtBags(it.availBags)}{uLabel}</strong>
          <span className="text-slate-400">
            {' '}
            (재고 {fmtBags(it.stockBags)}
            {it.incomingBags > 0 ? ` + 입고예정 ${fmtBags(it.incomingBags)}` : ''})
          </span>{' '}
          − {it.effectiveLeadDays}일소요{' '}
          <strong className="text-slate-900">{fmtBags(it.needUntilArrivalBags)}{uLabel}</strong> ={' '}
          <strong className={shortage ? 'text-rose-700' : 'text-emerald-700'}>
            {shortage ? `부족 ${fmtBags(diffAbs)}${uLabel}` : `여유 +${fmtBags(diffAbs)}${uLabel}`}
          </strong>
        </span>
        <span className="text-slate-300">|</span>
        <span className="tabular-nums text-slate-500">
          일소요 {fmtBags(it.dailyUsage)}{uLabel} · 입수 {it.packUnit}{uLabel}/박스
        </span>
      </div>
    );
  };

  const renderItemRow = (it: ComputedBriefingItem, idx: number, hideSupplier = false) => {
    const r = it.src.row;
    const curBoxes = it.src.dayQty;
    const boxPrice = it.src.boxPrice || calcBoxPrice(r.bagPrice, it.packUnit);
    const amount = curBoxes * boxPrice;

    return (
      <tr
        key={r.id}
        className={`border-b border-slate-200/80 hover:bg-slate-50/80 transition-colors ${
          it.becameShortageByCutoff ? 'bg-rose-50/40' : ''
        }`}
      >
        <td className="py-3 pl-4 pr-2 text-[12.5px] text-slate-400 tabular-nums align-top w-10">
          {idx + 1}
        </td>
        <td className="py-3 px-2 align-top">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/80">
              {r.warehouse || '상온'}
            </span>
            <button
              type="button"
              onClick={() => onOpenSimulation(r)}
              className="text-[14.5px] font-bold text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
              title="클릭하여 일자별 재고 시뮬레이션 확인"
            >
              {r.name}
            </button>
            {it.becameShortageByCutoff && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                <AlertTriangle className="w-3 h-3" />
                10시 마감경과 쇼트
              </span>
            )}
            {it.surgePct !== null && (
              <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                수요급증 +{it.surgePct}%
              </span>
            )}
            {it.src.isConfirmedToday && (
              <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                오늘 확정됨
              </span>
            )}
          </div>
          {renderRationaleLine(it)}
        </td>

        {!hideSupplier && (
          <td className="py-3 px-2 align-top">
            <div className="text-[13px] xl:text-[13.5px] font-semibold text-slate-800 leading-snug break-keep">
              {r.supplier || '-'}
            </div>
            <div className="text-[11px] xl:text-[11.5px] text-slate-500 mt-0.5 leading-snug">
              D+{it.effectiveLeadDays}
              {it.isPost10Delayed && <span className="text-rose-600 font-bold"> (+1일)</span>}
              {it.orderInfo.cutoffTime ? ` · ${it.orderInfo.cutoffTime} 마감` : ''}
            </div>
          </td>
        )}

        <td className="py-3 px-2 align-top text-[12.5px] xl:text-[13px] tabular-nums leading-snug">
          <div className={it.netBagsAtArrival < 0 ? 'font-bold text-rose-700' : 'font-semibold text-slate-700'}>
            {it.shortageDate ? `${fmtShortDate(it.shortageDate)} 소진` : '여유'}
            <span className="text-[11px] xl:text-[11.5px] font-normal text-slate-500 ml-1 inline-block">
              ({it.daysLeft >= 30 ? '30일+' : `${it.daysLeft.toFixed(1)}일`})
            </span>
          </div>
          <div className="text-[11.5px] xl:text-[12px] text-slate-500 mt-0.5">
            입고 {fmtShortDate(it.arrivalDate)}
          </div>
        </td>

        <td className="py-3 px-1.5 align-top text-right">
          <div className="inline-flex items-center gap-0.5 xl:gap-1">
            <button
              type="button"
              onClick={() => onChangeBoxes(r.id, Math.max(0, curBoxes - 1))}
              className="w-6 h-6 xl:w-7 xl:h-7 shrink-0 inline-flex items-center justify-center rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
              aria-label="수량 감소"
            >
              <Minus className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
            </button>
            <input
              type="number"
              min={0}
              value={curBoxes}
              onChange={(e) => onChangeBoxes(r.id, Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              className={`w-11 xl:w-14 h-6 xl:h-7 text-center text-[13px] xl:text-[14px] font-bold tabular-nums rounded border focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                curBoxes > 0
                  ? 'border-blue-500 bg-blue-50/40 text-blue-900'
                  : 'border-slate-300 bg-white text-slate-500'
              }`}
            />
            <button
              type="button"
              onClick={() => onChangeBoxes(r.id, curBoxes + 1)}
              className="w-6 h-6 xl:w-7 xl:h-7 shrink-0 inline-flex items-center justify-center rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
              aria-label="수량 증가"
            >
              <Plus className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
            </button>
          </div>
          <div className="text-[11px] xl:text-[11.5px] text-slate-500 mt-0.5 tabular-nums leading-snug">
            {activeTier === 'tomorrow' && curBoxes === 0 ? (
              <button
                type="button"
                onClick={() => onChangeBoxes(r.id, it.recommendedBoxes)}
                className="text-blue-700 hover:underline font-semibold cursor-pointer"
              >
                미리 담기 ({it.recommendedBoxes}b)
              </button>
            ) : (
              <span>
                권장 {it.recommendedBoxes}b ({fmtBags(curBoxes * it.packUnit)}{getDisplayUnit(r.unit)})
              </span>
            )}
          </div>
        </td>

        <td className="py-3 pl-1.5 pr-3 align-top text-right">
          <div className="text-[12.5px] xl:text-[14px] font-bold text-slate-900 tabular-nums">{fmtWon(amount)}</div>
          <button
            type="button"
            onClick={() => onOpenSimulation(r)}
            className="mt-1 inline-flex items-center gap-1 text-[11px] xl:text-[11.5px] text-slate-500 hover:text-blue-700 cursor-pointer"
          >
            <BarChart3 className="w-3 h-3" />
            <span>시뮬</span>
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="w-full bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* 상단 3단 긴급도 분류 스트립 (Ledger & Ink) */}
      <div className="grid grid-cols-1 md:grid-cols-3 border-b border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200">
        <button
          type="button"
          onClick={() => setActiveTier('today')}
          className={`text-left px-5 py-3.5 transition cursor-pointer ${
            activeTier === 'today' ? 'bg-slate-900 text-white' : 'bg-white hover:bg-slate-50 text-slate-900'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-[13px] font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              오늘 필수 발주
            </span>
            {counts.today.cutoffRisk > 0 && (
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-rose-500 text-white">
                마감밀림 +{counts.today.cutoffRisk}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-[24px] font-black tracking-tight">{counts.today.count}건</span>
            <span className={`text-[13.5px] font-semibold ${activeTier === 'today' ? 'text-slate-300' : 'text-slate-500'}`}>
              {counts.today.boxes.toLocaleString()}박스 · {fmtWon(counts.today.amount)}
            </span>
          </div>
          <div className={`text-[11.5px] mt-0.5 ${activeTier === 'today' ? 'text-slate-400' : 'text-slate-500'}`}>
            오늘 안 넣으면 리드타임 내 쇼트 예상 또는 당일 발주 배정
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTier('tomorrow')}
          className={`text-left px-5 py-3.5 transition cursor-pointer ${
            activeTier === 'tomorrow' ? 'bg-slate-900 text-white' : 'bg-white hover:bg-slate-50 text-slate-900'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-[13px] font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              내일 발주 예정 (합포장 검토)
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-[24px] font-black tracking-tight">{counts.tomorrow.count}건</span>
            <span className={`text-[13.5px] font-semibold ${activeTier === 'tomorrow' ? 'text-slate-300' : 'text-slate-500'}`}>
              예상 {counts.tomorrow.boxes.toLocaleString()}박스 · {fmtWon(counts.tomorrow.amount)}
            </span>
          </div>
          <div className={`text-[11.5px] mt-0.5 ${activeTier === 'tomorrow' ? 'text-slate-400' : 'text-slate-500'}`}>
            1~2일 내 발주 예정 — 같은 거래처 오늘 발주와 묶음 가능
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTier('safe')}
          className={`text-left px-5 py-3.5 transition cursor-pointer ${
            activeTier === 'safe' ? 'bg-slate-900 text-white' : 'bg-white hover:bg-slate-50 text-slate-900'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-[13px] font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              여유 품목 (3일 이상)
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-[24px] font-black tracking-tight">{counts.safe.count}건</span>
            <span className={`text-[13.5px] font-semibold ${activeTier === 'safe' ? 'text-slate-300' : 'text-slate-500'}`}>
              발주 불필요
            </span>
          </div>
          <div className={`text-[11.5px] mt-0.5 ${activeTier === 'safe' ? 'text-slate-400' : 'text-slate-500'}`}>
            재고 충분 — 기본 숨김 처리로 화면 노이즈 제거
          </div>
        </button>
      </div>

      {/* 컨트롤 바: 품목별/거래처별 묶음 + 10시 마감 경과 시뮬 + 검색 */}
      <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-lg bg-slate-200/80 border border-slate-300/60 text-[12.5px]">
            <button
              type="button"
              onClick={() => setGroupMode('item')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-bold transition cursor-pointer ${
                groupMode === 'item' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              품목별
            </button>
            <button
              type="button"
              onClick={() => setGroupMode('supplier')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-bold transition cursor-pointer ${
                groupMode === 'supplier' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              거래처별 묶음
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPost10Mode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-bold border transition cursor-pointer ${
              post10Mode
                ? 'bg-rose-600 text-white border-rose-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
            title="오전 10시 마감 경과 시 신선/조기마감 거래처 입고일이 +1일 밀리는 상황을 즉시 시뮬레이션합니다."
          >
            <Clock className="w-3.5 h-3.5" />
            <span>10시 마감 경과 (+1일 입고) {post10Mode ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="품목명 · 거래처 · 창고 검색"
              className="pl-8 pr-7 py-1.5 w-56 text-[13px] bg-white border border-slate-300 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenOrderSheet}
            className="px-3 py-1.5 rounded-lg text-[12.5px] font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
          >
            전체 발주시트로 보기
          </button>
        </div>
      </div>

      {/* 본문: 품목별 테이블 OR 거래처별 묶음 */}
      {visibleItems.length === 0 ? (
        <div className="py-16 text-center text-slate-500 text-[14px]">
          {activeTier === 'today'
            ? '오늘 필수 발주 품목이 없습니다.'
            : activeTier === 'tomorrow'
            ? '내일 발주 예정 품목이 없습니다.'
            : '표시할 여유 품목이 없습니다.'}
        </div>
      ) : groupMode === 'item' ? (
        <div className="w-full overflow-x-hidden">
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col className="w-[4%]" />
              <col className="w-[38%]" />
              <col className="w-[16%]" />
              <col className="w-[15%]" />
              <col className="w-[15%]" />
              <col className="w-[12%]" />
            </colgroup>
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11.5px] xl:text-[12.5px] font-bold text-slate-600">
                <th className="py-2.5 pl-3 pr-1 text-left">#</th>
                <th className="py-2.5 px-2 text-left">품목명 · 1줄 산출 근거</th>
                <th className="py-2.5 px-2 text-left">거래처 · 마감</th>
                <th className="py-2.5 px-2 text-left">소진 → 입고</th>
                <th className="py-2.5 px-1.5 text-right">발주 수량 (박스)</th>
                <th className="py-2.5 pl-1.5 pr-3 text-right">예상 금액</th>
              </tr>
            </thead>
            <tbody>{visibleItems.map((it, idx) => renderItemRow(it, idx, false))}</tbody>
          </table>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {supplierGroups.map((grp) => (
            <div key={grp.supplier} className="bg-white">
              {/* 거래처 헤더 */}
              <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[15px] font-black text-slate-900">{grp.supplier}</span>
                  <span className="text-[12.5px] font-semibold text-slate-600 tabular-nums">
                    {grp.items.length}품목 · {grp.totalBoxes.toLocaleString()}박스 ·{' '}
                    <strong className="text-slate-900">{fmtWon(grp.totalAmount)}</strong>
                  </span>
                  {grp.orderInfo.cutoffTime && (
                    <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      {grp.orderInfo.cutoffTime} 마감 · {grp.orderInfo.channelLabel}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopySupplierText(grp)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {copiedSupplier === grp.supplier ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>발주 텍스트 복사</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* 합포장 힌트 배너: 같은 거래처에 내일 발주 예정 품목이 있을 때 */}
              {activeTier === 'today' && grp.tomorrowCandidates.length > 0 && (
                <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12.5px] text-amber-950 flex flex-wrap items-center gap-1.5">
                    <PackagePlus className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      같은 거래처에 <strong>내일 발주 예정 {grp.tomorrowCandidates.length}건</strong>이 있습니다 (
                      {grp.tomorrowCandidates
                        .slice(0, 2)
                        .map((c) => `${c.src.row.name} ${c.recommendedBoxes}박스`)
                        .join(', ')}
                      {grp.tomorrowCandidates.length > 2 ? ` 외 ${grp.tomorrowCandidates.length - 2}건` : ''})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      for (const c of grp.tomorrowCandidates) {
                        onChangeBoxes(c.src.row.id, c.recommendedBoxes);
                      }
                    }}
                    className="px-2.5 py-1 rounded-md text-[12px] font-bold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer whitespace-nowrap"
                  >
                    내일 예정 {grp.tomorrowCandidates.length}건 함께 묶기
                  </button>
                </div>
              )}

              <table className="w-full table-fixed border-collapse">
                <colgroup>
                  <col className="w-[4%]" />
                  <col className="w-[50%]" />
                  <col className="w-[17%]" />
                  <col className="w-[16%]" />
                  <col className="w-[13%]" />
                </colgroup>
                <tbody>{grp.items.map((it, idx) => renderItemRow(it, idx, true))}</tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
