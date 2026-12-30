'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  Truck,
} from 'lucide-react';
import type {
  ItemSimulationDay,
  VirtualOrderEvent,
  VirtualOrderPlanResult,
} from '@/lib/gfs/itemSimulation';

export interface SimReplayAiContext {
  leadDays?: number;
  orderDay?: string;
  warehouse?: string;
  supplier?: string;
  currentStockBags?: number;
  incomingBags?: number;
  consumedSinceSnap?: number;
  targetOrderDays?: number;
  lossRate?: number;
  pendingPoCount?: number;
  rollingTotalBoxes?: number;
  rollingDays?: Array<{
    orderDate: string;
    weekday: string;
    recommendedBoxes: number;
    arrivalDate?: string;
  }>;
}

type ReplayScenario = 'auto' | 'current';

interface SimReplayPlayerProps {
  itemName: string;
  unitLabel: string;
  packUnit: number;
  dailyUsage: number;
  safetyFloorBags: number;
  minSafetyDays: number;
  /** 현재 발주표 입력안 10일 시뮬레이션 */
  plannedDays: ItemSimulationDay[];
  /** 무쇼트 자동 최적 발주안 10일 시뮬레이션 (simulateVirtualOrderPlan 결과) */
  autoPlan?: VirtualOrderPlanResult | null;
  /** 미발주(기발주 PO만 반영) 비교 기준 10일 시뮬레이션 */
  baselineDays?: ItemSimulationDay[];
  /** 외부에서 열릴 때 자동 재생 여부 */
  autoPlay?: boolean;
  /** 무쇼트 자동안을 발주표에 한 번에 적용하는 콜백 */
  onApplyAutoPlan?: (orders: VirtualOrderEvent[]) => void;
  /** 로컬 AI(Ollama) 진단용 부가 컨텍스트 */
  aiContext?: SimReplayAiContext;
}

type SpeedOpt = 0.5 | 1 | 2;

const SPEED_MS: Record<SpeedOpt, number> = {
  0.5: 1350,
  1: 750,
  2: 380,
};

export function SimReplayPlayer({
  itemName,
  unitLabel,
  packUnit,
  dailyUsage,
  safetyFloorBags,
  minSafetyDays,
  plannedDays,
  autoPlan,
  baselineDays,
  autoPlay = false,
  onApplyAutoPlan,
  aiContext,
}: SimReplayPlayerProps) {
  const hasAutoPlan = Boolean(autoPlan && autoPlan.days.length > 0);
  const [scenario, setScenario] = useState<ReplayScenario>(hasAutoPlan ? 'auto' : 'current');
  const activePlannedDays = scenario === 'auto' && autoPlan ? autoPlan.days : plannedDays;
  const activeOrderEvents = useMemo<VirtualOrderEvent[]>(
    () => (scenario === 'auto' && autoPlan ? autoPlan.orders : []),
    [scenario, autoPlan]
  );
  const ordersByDate = useMemo(() => {
    const map = new Map<string, VirtualOrderEvent[]>();
    for (const ev of activeOrderEvents) {
      const list = map.get(ev.orderDate) || [];
      list.push(ev);
      map.set(ev.orderDate, list);
    }
    return map;
  }, [activeOrderEvents]);

  const totalFrames = activePlannedDays.length;
  const [frameIdx, setFrameIdx] = useState<number>(autoPlay ? 0 : Math.max(0, totalFrames - 1));
  const [playing, setPlaying] = useState<boolean>(autoPlay);
  const [speed, setSpeed] = useState<SpeedOpt>(1);
  const [showCompare, setShowCompare] = useState<boolean>(true);
  const timerRef = useRef<number | null>(null);

  // 로컬 AI(Ollama) 진단 상태 (열 때만 상태 확인 — 평소 부하 ZERO)
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [aiStatus, setAiStatus] = useState<{
    checked: boolean;
    loading: boolean;
    available: boolean;
    models: string[];
    selectedModel: string;
    reason?: string;
  }>({
    checked: false,
    loading: false,
    available: false,
    models: [],
    selectedModel: '',
  });
  const [aiQuestion, setAiQuestion] = useState<string>('');
  const [aiAsking, setAiAsking] = useState<boolean>(false);
  const [aiAnswer, setAiAnswer] = useState<{
    text: string;
    model: string;
    elapsedSec: string;
    question: string;
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // 품목 바뀌면 리셋
  useEffect(() => {
    setScenario(hasAutoPlan ? 'auto' : 'current');
    setFrameIdx(autoPlay ? 0 : Math.max(0, activePlannedDays.length - 1));
    setPlaying(autoPlay);
    setAiAnswer(null);
    setAiError(null);
  }, [itemName, autoPlay, hasAutoPlan, activePlannedDays.length]);

  const checkLocalAi = async () => {
    setAiStatus((prev) => ({ ...prev, loading: true }));
    try {
      const res = await fetch('/api/gfs/sim-ai', { cache: 'no-store' });
      const data = (await res.json()) as {
        available?: boolean;
        models?: string[];
        defaultModel?: string;
        reason?: string;
      };
      const models = Array.isArray(data.models) ? data.models : [];
      setAiStatus({
        checked: true,
        loading: false,
        available: Boolean(data.available && models.length > 0),
        models,
        selectedModel: data.defaultModel || models[0] || '',
        reason: data.reason,
      });
    } catch {
      setAiStatus({
        checked: true,
        loading: false,
        available: false,
        models: [],
        selectedModel: '',
        reason: '로컬 AI 상태 확인에 실패했습니다.',
      });
    }
  };

  const handleToggleAi = () => {
    const next = !aiOpen;
    setAiOpen(next);
    if (next && !aiStatus.checked && !aiStatus.loading) {
      void checkLocalAi();
    }
  };

  const askLocalAi = async (overrideQ?: string) => {
    if (aiAsking) return;
    const q = (overrideQ ?? aiQuestion).trim() || '현재 발주량이 적정한지, 과다/부족 구간을 핵심만 진단해 주세요.';
    setAiAsking(true);
    setAiError(null);
    try {
      const res = await fetch('/api/gfs/sim-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: aiStatus.selectedModel || undefined,
          question: q,
          itemName,
          unitLabel,
          packUnit,
          dailyUsage,
          safetyFloorBags,
          minSafetyDays,
          leadDays: aiContext?.leadDays,
          orderDay: aiContext?.orderDay,
          warehouse: aiContext?.warehouse,
          supplier: aiContext?.supplier,
          currentStockBags: aiContext?.currentStockBags,
          incomingBags: aiContext?.incomingBags,
          consumedSinceSnap: aiContext?.consumedSinceSnap,
          targetOrderDays: aiContext?.targetOrderDays,
          lossRate: aiContext?.lossRate,
          pendingPoCount: aiContext?.pendingPoCount,
          plannedDays: activePlannedDays,
          baselineDays,
          rollingTotalBoxes:
            scenario === 'auto' && autoPlan
              ? autoPlan.totalOrderBoxes
              : aiContext?.rollingTotalBoxes,
          rollingDays:
            scenario === 'auto' && autoPlan
              ? autoPlan.orders.map((o) => ({
                  orderDate: o.orderDate,
                  weekday: o.orderWeekday,
                  recommendedBoxes: o.boxes,
                  arrivalDate: o.arrivalDate,
                }))
              : aiContext?.rollingDays,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        answer?: string;
        model?: string;
        elapsedMs?: number;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.answer) {
        setAiError(data.error || '로컬 AI 응답을 받지 못했습니다.');
        return;
      }
      setAiAnswer({
        text: data.answer,
        model: data.model || aiStatus.selectedModel,
        elapsedSec: ((data.elapsedMs || 0) / 1000).toFixed(1),
        question: q,
      });
      if (!overrideQ) setAiQuestion('');
    } catch {
      setAiError('로컬 AI 요청 중 네트워크 오류가 발생했습니다.');
    } finally {
      setAiAsking(false);
    }
  };

  useEffect(() => {
    if (!playing || totalFrames <= 1) return;
    timerRef.current = window.setInterval(() => {
      setFrameIdx((prev) => {
        if (prev >= totalFrames - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, SPEED_MS[speed]);
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [playing, speed, totalFrames]);

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (frameIdx >= totalFrames - 1) {
      setFrameIdx(0);
    }
    setPlaying(true);
  };

  const handleRestart = () => {
    setFrameIdx(0);
    setPlaying(true);
  };

  // 전체 판정 (AI 스마트 진단 — 즉각 계산, 지연/API 비용 ZERO)
  const verdict = useMemo(() => {
    if (activePlannedDays.length === 0 || dailyUsage <= 0) {
      return {
        tone: 'slate' as const,
        badge: '진단 보류',
        headline: '일소진량이 없어 시뮬레이션 판정이 필요 없습니다.',
        detail: '',
      };
    }
    const minClosing = Math.min(...activePlannedDays.map((d) => d.closingBags));
    const minBefore = Math.min(...activePlannedDays.map((d) => d.beforeDeliveryBags));
    const avgClosing =
      activePlannedDays.reduce((s, d) => s + Math.max(0, d.closingBags), 0) / activePlannedDays.length;
    const minRemDays = Math.round((minBefore / dailyUsage) * 10) / 10;
    const avgRemDays = Math.round((avgClosing / dailyUsage) * 10) / 10;
    const firstShort = activePlannedDays.find((d) => d.status === 'shortage');
    const firstBelowFloor = activePlannedDays.find((d) => d.beforeDeliveryBags < safetyFloorBags);
    const totalPlannedBoxes = activePlannedDays.reduce((s, d) => s + d.plannedIncomingBoxes, 0);

    const baseMinBefore =
      baselineDays && baselineDays.length > 0
        ? Math.min(...baselineDays.map((d) => d.beforeDeliveryBags))
        : null;
    const compareText =
      baseMinBefore !== null && baseMinBefore !== minBefore
        ? ` (미발주 시 최저 ${baseMinBefore.toLocaleString()}${unitLabel} → 현재 ${minBefore.toLocaleString()}${unitLabel})`
        : '';

    const modePrefix = scenario === 'auto' ? '[무쇼트 자동안] ' : '[현재 입력안] ';

    if (firstShort) {
      const needAddBoxes = Math.max(
        1,
        Math.ceil((safetyFloorBags - minBefore) / Math.max(1, packUnit))
      );
      return {
        tone: 'rose' as const,
        badge: scenario === 'auto' ? '리드타임 내 긴급' : '부족 · 쇼트 위험',
        headline:
          scenario === 'auto'
            ? `${modePrefix}${firstShort.date.slice(5)}(${firstShort.weekday})은 리드타임 내 입고 불가로 긴급 조달 필요`
            : `${modePrefix}${firstShort.date.slice(5)}(${firstShort.weekday}) 재고 소진 위험이 있습니다`,
        detail: `최저 ${minBefore.toLocaleString()}${unitLabel} (${minRemDays}일치) · 약 +${needAddBoxes}b 보강 검토${compareText}`,
      };
    }
    if (firstBelowFloor) {
      const needAddBoxes = Math.max(
        1,
        Math.ceil((safetyFloorBags - minBefore) / Math.max(1, packUnit))
      );
      return {
        tone: 'amber' as const,
        badge: '방어선 하회',
        headline: `${modePrefix}${firstBelowFloor.date.slice(5)}(${firstBelowFloor.weekday})에 최소 방어선(${Number.isInteger(minSafetyDays) ? minSafetyDays.toFixed(1) : String(minSafetyDays)}일) 아래로 내려갑니다`,
        detail: `쇼트는 없으나 최저 ${minBefore.toLocaleString()}${unitLabel} (${minRemDays}일치) · 여유 원하시면 +${needAddBoxes}b${compareText}`,
      };
    }
    if (scenario !== 'auto' && totalPlannedBoxes > 0 && minRemDays >= 4.0 && avgRemDays >= 6.0) {
      const excessBags = Math.max(0, minBefore - safetyFloorBags);
      const trimBoxes = Math.floor(excessBags / Math.max(1, packUnit));
      return {
        tone: 'amber' as const,
        badge: '과다 발주 가능',
        headline: `${modePrefix}전 구간 넉넉하지만 발주량이 다소 많을 수 있습니다`,
        detail: `최저 ${minClosing.toLocaleString()}${unitLabel} (${minRemDays}일치) · 평균 ${avgRemDays}일치 유지${
          trimBoxes > 0 ? ` → 약 -${trimBoxes}b 줄여도 방어선 충족` : ''
        }${compareText}`,
      };
    }
    return {
      tone: 'emerald' as const,
      badge: scenario === 'auto' ? '무쇼트 · 최적 배치' : '적정 · 딱 맞음',
      headline:
        scenario === 'auto'
          ? `${modePrefix}향후 ${activePlannedDays.length}일 전 구간 쇼트 0건 · 적시에 총 ${
              autoPlan?.totalOrderBoxes ?? totalPlannedBoxes
            }b 자동 발주`
          : `${modePrefix}향후 ${activePlannedDays.length}일 쇼트 없이 최소 ${minRemDays}일치 이상 안정 유지됩니다`,
      detail: `최저 ${minBefore.toLocaleString()}${unitLabel} (${minRemDays}일치) · 평균 ${avgRemDays}일치${compareText}`,
    };
  }, [
    activePlannedDays,
    baselineDays,
    dailyUsage,
    safetyFloorBags,
    minSafetyDays,
    packUnit,
    unitLabel,
    scenario,
    autoPlan,
  ]);

  if (activePlannedDays.length === 0) return null;

  const activeDay = activePlannedDays[Math.min(frameIdx, activePlannedDays.length - 1)];
  const activeDayOrders = ordersByDate.get(activeDay.date) || [];
  const activeBaseDay =
    baselineDays && baselineDays.length > frameIdx ? baselineDays[frameIdx] : undefined;

  // SVG 차트 좌표 계산
  const W = 680;
  const H = 208;
  const padL = 48;
  const padR = 16;
  const padT = 26;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = [
    0,
    safetyFloorBags,
    ...activePlannedDays.flatMap((d) => [d.closingBags, d.beforeDeliveryBags]),
    ...(showCompare && baselineDays
      ? baselineDays.flatMap((d) => [d.closingBags, d.beforeDeliveryBags])
      : []),
  ];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals, dailyUsage * 2, 10);
  const yMin = rawMin < 0 ? rawMin * 1.15 : 0;
  const yMax = rawMax * 1.12;
  const span = Math.max(1, yMax - yMin);

  const xAt = (i: number) =>
    totalFrames <= 1 ? padL + plotW / 2 : padL + (i / (totalFrames - 1)) * plotW;
  const yAt = (v: number) => padT + ((yMax - v) / span) * plotH;

  const zeroY = yAt(0);
  const floorY = yAt(safetyFloorBags);
  const activeX = xAt(frameIdx);

  const buildPath = (arr: ItemSimulationDay[], maxI: number) =>
    arr
      .slice(0, maxI + 1)
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(d.closingBags).toFixed(1)}`)
      .join(' ');

  const buildArea = (arr: ItemSimulationDay[], maxI: number) => {
    const sliced = arr.slice(0, maxI + 1);
    if (sliced.length === 0) return '';
    const line = sliced
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(d.closingBags).toFixed(1)}`)
      .join(' ');
    const lastX = xAt(sliced.length - 1).toFixed(1);
    const firstX = xAt(0).toFixed(1);
    return `${line} L ${lastX} ${zeroY.toFixed(1)} L ${firstX} ${zeroY.toFixed(1)} Z`;
  };

  const tankMax = Math.max(1, dailyUsage * 5, activeDay.closingBags, safetyFloorBags * 1.5);
  const tankPct = Math.max(0, Math.min(100, Math.round((activeDay.closingBags / tankMax) * 100)));
  const floorTankPct = Math.max(0, Math.min(100, Math.round((safetyFloorBags / tankMax) * 100)));

  const toneStyles = {
    emerald: 'border-emerald-200 bg-emerald-50/90 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50/90 text-amber-900',
    rose: 'border-rose-200 bg-rose-50/90 text-rose-900',
    slate: 'border-slate-200 bg-slate-50 text-slate-700',
  }[verdict.tone];

  const toneBadge = {
    emerald: 'bg-emerald-600 text-white',
    amber: 'bg-amber-500 text-white',
    rose: 'bg-rose-600 text-white',
    slate: 'bg-slate-500 text-white',
  }[verdict.tone];

  const currentTotalBoxes = plannedDays.reduce((s, d) => s + d.plannedIncomingBoxes, 0);

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
      {/* ⓪ 시나리오 전환 바: 무쇼트 자동안 vs 현재 입력안 */}
      {hasAutoPlan && (
        <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => {
                setScenario('auto');
                setFrameIdx(0);
                setPlaying(true);
              }}
              className={`rounded-md px-2.5 py-1 text-[11.5px] font-bold transition cursor-pointer whitespace-nowrap ${
                scenario === 'auto'
                  ? 'bg-indigo-500 text-white shadow-xs'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              무쇼트 자동안 ({autoPlan?.totalOrderBoxes ?? 0}b)
            </button>
            <button
              type="button"
              onClick={() => {
                setScenario('current');
                setFrameIdx(0);
                setPlaying(true);
              }}
              className={`rounded-md px-2.5 py-1 text-[11.5px] font-bold transition cursor-pointer whitespace-nowrap ${
                scenario === 'current'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              현재 입력안 ({Math.round(currentTotalBoxes)}b)
            </button>
          </div>
          {scenario === 'auto' && onApplyAutoPlan && autoPlan && autoPlan.orders.length > 0 && (
            <button
              type="button"
              onClick={() => onApplyAutoPlan(autoPlan.orders)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-2.5 py-1 text-[11.5px] font-black transition cursor-pointer whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              이 자동안 발주표에 적용 ({autoPlan.orders.length}회 · {autoPlan.totalOrderBoxes}b)
            </button>
          )}
        </div>
      )}

      {/* ① AI 스마트 진단 배너 */}
      <div className={`px-3.5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${toneStyles}`}>
        <div className="flex items-start gap-2 min-w-0">
          <span className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black ${toneBadge}`}>
            {verdict.tone === 'emerald' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : verdict.tone === 'rose' || verdict.tone === 'amber' ? (
              <ShieldAlert className="w-3 h-3" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            {verdict.badge}
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-bold leading-tight">{verdict.headline}</div>
            {verdict.detail && (
              <div className="text-[11px] opacity-85 mt-0.5 font-mono tabular-nums">
                {verdict.detail}
              </div>
            )}
          </div>
        </div>
        {baselineDays && baselineDays.length > 0 && (
          <label className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-bold cursor-pointer select-none opacity-90">
            <input
              type="checkbox"
              checked={showCompare}
              onChange={(e) => setShowCompare(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-slate-300 cursor-pointer"
            />
            미발주 비교선
          </label>
        )}
      </div>

      {/* ② 메인 SVG 타임라인 무대 */}
      <div className="p-3 bg-gradient-to-b from-slate-50/70 to-white">
        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label="10일 재고 시뮬레이션 재생 그래프"
          >
            <defs>
              <linearGradient id="gfsSimAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* 0 이하 위험 구역 음영 */}
            {rawMin < 0 && (
              <rect
                x={padL}
                y={zeroY}
                width={plotW}
                height={Math.max(0, padT + plotH - zeroY)}
                fill="#f43f5e"
                fillOpacity="0.08"
              />
            )}

            {/* 가로 가이드라인 & Y축 눈금 */}
            {[yMax, safetyFloorBags > 0 ? safetyFloorBags : 0, 0].map((val, idx) => {
              const y = yAt(val);
              if (y < padT - 4 || y > padT + plotH + 4) return null;
              const isFloor = idx === 1 && safetyFloorBags > 0;
              const isZero = idx === 2;
              return (
                <g key={`grid-${idx}`}>
                  <line
                    x1={padL}
                    x2={padL + plotW}
                    y1={y}
                    y2={y}
                    stroke={isZero ? '#f43f5e' : isFloor ? '#f59e0b' : '#cbd5e1'}
                    strokeWidth={isZero ? 1.2 : isFloor ? 1.1 : 0.7}
                    strokeDasharray={isZero ? '0' : '4 3'}
                    opacity={isZero ? 0.7 : 0.85}
                  />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="9.5"
                    fontFamily="ui-monospace, monospace"
                    fontWeight={isFloor || isZero ? '700' : '500'}
                    fill={isZero ? '#e11d48' : isFloor ? '#d97706' : '#64748b'}
                  >
                    {isFloor ? `${Math.round(val)}(${minSafetyDays}일)` : Math.round(val)}
                  </text>
                </g>
              );
            })}

            {/* 미발주 비교 곡선 (회색 점선) */}
            {showCompare && baselineDays && baselineDays.length > 0 && (
              <path
                d={buildPath(baselineDays, frameIdx)}
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                strokeLinejoin="round"
              />
            )}

            {/* 추천/계획 면적 + 실선 */}
            <path d={buildArea(activePlannedDays, frameIdx)} fill="url(#gfsSimAreaGrad)" />
            <path
              d={buildPath(activePlannedDays, frameIdx)}
              fill="none"
              stroke="#4f46e5"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* 현재 재생 위치 수직선 */}
            <line
              x1={activeX}
              x2={activeX}
              y1={padT - 6}
              y2={padT + plotH}
              stroke="#4f46e5"
              strokeWidth="1.2"
              strokeDasharray="3 2"
              opacity="0.65"
            />

            {/* 날짜별 포인트 + 발주 실행 배지 + 입고 트럭 배지 + 쇼트 펄스 */}
            {activePlannedDays.map((d, i) => {
              const cx = xAt(i);
              const cy = yAt(d.closingBags);
              const reached = i <= frameIdx;
              const isCur = i === frameIdx;
              const isShort = d.status === 'shortage';
              const hasIn = d.totalIncomingBoxes > 0;
              const dayOrders = ordersByDate.get(d.date) || [];
              const dayOrderTotal = dayOrders.reduce((s, o) => s + o.boxes, 0);
              return (
                <g
                  key={d.date}
                  onClick={() => {
                    setPlaying(false);
                    setFrameIdx(i);
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  {/* X축 라벨 */}
                  <text
                    x={cx}
                    y={H - 22}
                    textAnchor="middle"
                    fontSize={isCur ? '10.5' : '9.5'}
                    fontWeight={isCur ? '800' : '600'}
                    fill={
                      isCur
                        ? '#312e81'
                        : d.weekday === '일'
                        ? '#e11d48'
                        : d.weekday === '토'
                        ? '#0284c7'
                        : '#64748b'
                    }
                  >
                    {d.date.slice(8)}({d.weekday})
                  </text>

                  {/* 발주 실행 마커 (무쇼트 자동안) */}
                  {dayOrderTotal > 0 && (
                    <g opacity={reached ? 1 : 0.4}>
                      <rect
                        x={cx - 21}
                        y={H - 16}
                        width="42"
                        height="13"
                        rx="3.5"
                        fill={isCur ? '#4338ca' : '#6366f1'}
                      />
                      <text
                        x={cx}
                        y={H - 6.5}
                        textAnchor="middle"
                        fontSize="7.8"
                        fontWeight="800"
                        fill="#ffffff"
                        fontFamily="ui-monospace, monospace"
                      >
                        발주{dayOrderTotal}b
                      </text>
                    </g>
                  )}

                  {/* 입고 마커 (+Nb) */}
                  {hasIn && (
                    <g opacity={reached ? 1 : 0.35}>
                      <rect
                        x={cx - 16}
                        y={Math.max(2, cy - 22)}
                        width="32"
                        height="14"
                        rx="4"
                        fill={isCur ? '#0369a1' : '#0284c7'}
                      />
                      <text
                        x={cx}
                        y={Math.max(12, cy - 12)}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="800"
                        fill="#ffffff"
                        fontFamily="ui-monospace, monospace"
                      >
                        +{d.totalIncomingBoxes}b
                      </text>
                    </g>
                  )}

                  {/* 점 */}
                  {isCur && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r="9"
                      fill={isShort ? '#f43f5e' : '#4f46e5'}
                      opacity="0.18"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isCur ? '5' : hasIn || isShort ? '3.8' : '2.8'}
                    fill={
                      !reached
                        ? '#e2e8f0'
                        : isShort
                        ? '#e11d48'
                        : hasIn
                        ? '#0284c7'
                        : d.beforeDeliveryBags < safetyFloorBags
                        ? '#f59e0b'
                        : '#4f46e5'
                    }
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </svg>
        </div>

        {/* ③ 현재 프레임 "라이브 계기판" + 재고 탱크 게이지 + 실시간 자막 */}
        {(activeDayOrders.length > 0 || activeDay.totalIncomingBoxes > 0 || activeDay.status === 'shortage') && (
          <div
            className={`mt-2 rounded-lg border px-3 py-1.5 text-[11.5px] font-bold flex flex-wrap items-center gap-x-2 gap-y-1 ${
              activeDay.status === 'shortage'
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : activeDayOrders.length > 0
                ? 'border-indigo-200 bg-indigo-50 text-indigo-900'
                : 'border-sky-200 bg-sky-50 text-sky-900'
            }`}
          >
            {activeDay.status === 'shortage' && (
              <span>
                쇼트 경고: {activeDay.date.slice(5)}({activeDay.weekday}){' '}
                {activeDay.shortageReason === 'before_delivery'
                  ? `입고 전 ${activeDay.beforeDeliveryBags}${unitLabel} (리드타임 내 긴급 조달 필요)`
                  : `기말 ${activeDay.closingBags}${unitLabel}`}
              </span>
            )}
            {activeDayOrders.map((ev, idx) => (
              <span key={`${ev.orderDate}-${ev.arrivalDate}-${idx}`}>
                발주 실행! {ev.orderDate.slice(5)}({ev.orderWeekday}) →{' '}
                {ev.arrivalDate.slice(5)}({ev.arrivalWeekday}) 입고 예정{' '}
                <strong className="font-mono">{ev.boxes}b</strong> ({ev.coveredUntilDate.slice(5)}까지 방어)
              </span>
            ))}
            {activeDay.totalIncomingBoxes > 0 && (
              <span>
                입고 도착! +{activeDay.totalIncomingBoxes}b 반영 → 기말{' '}
                {activeDay.closingBags.toLocaleString()}
                {unitLabel} ({activeDay.remainingDays}일치)
              </span>
            )}
          </div>
        )}
        <div className="mt-2 grid grid-cols-12 gap-2.5 items-center rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2">
          <div className="col-span-12 sm:col-span-3 flex items-center gap-2">
            {/* 세로 재고 탱크 */}
            <div className="relative w-6 h-12 rounded-md border border-slate-300 bg-white overflow-hidden shrink-0">
              <div
                style={{ height: `${tankPct}%` }}
                className={`absolute inset-x-0 bottom-0 transition-all duration-300 ${
                  activeDay.status === 'shortage'
                    ? 'bg-rose-500'
                    : activeDay.beforeDeliveryBags < safetyFloorBags
                    ? 'bg-amber-400'
                    : 'bg-indigo-500'
                }`}
              />
              {safetyFloorBags > 0 && (
                <div
                  style={{ bottom: `${floorTankPct}%` }}
                  className="absolute inset-x-0 border-t border-dashed border-amber-700/80"
                  title={`방어선 ${safetyFloorBags}${unitLabel}`}
                />
              )}
            </div>
            <div>
              <div className="text-[10px] font-bold text-slate-500">
                Day {frameIdx + 1} / {totalFrames}
              </div>
              <div className="text-[13.5px] font-black text-slate-900 tabular-nums">
                {activeDay.date.slice(5)} ({activeDay.weekday})
              </div>
            </div>
          </div>

          <div className="col-span-12 sm:col-span-9 grid grid-cols-4 gap-1.5 text-center">
            <div className="rounded-lg bg-white border border-slate-200/80 px-1.5 py-1">
              <div className="text-[9.5px] font-bold text-slate-400">기초</div>
              <div className="text-[12.5px] font-extrabold font-mono text-slate-800 tabular-nums">
                {activeDay.openingBags}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-slate-200/80 px-1.5 py-1">
              <div className="text-[9.5px] font-bold text-rose-500 inline-flex items-center gap-0.5 justify-center">
                <TrendingDown className="w-2.5 h-2.5" />소진
              </div>
              <div className="text-[12.5px] font-extrabold font-mono text-rose-600 tabular-nums">
                -{activeDay.expectedUsageBags}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-slate-200/80 px-1.5 py-1">
              <div className="text-[9.5px] font-bold text-sky-600 inline-flex items-center gap-0.5 justify-center">
                <Truck className="w-2.5 h-2.5" />입고
              </div>
              <div className="text-[12.5px] font-extrabold font-mono text-sky-700 tabular-nums">
                {activeDay.totalIncomingBoxes > 0
                  ? `+${activeDay.totalIncomingBoxes}b`
                  : '0'}
              </div>
            </div>
            <div
              className={`rounded-lg border px-1.5 py-1 ${
                activeDay.closingBags < 0
                  ? 'bg-rose-50 border-rose-300 text-rose-800'
                  : activeDay.beforeDeliveryBags < safetyFloorBags
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-900'
              }`}
            >
              <div className="text-[9.5px] font-bold opacity-75">
                기말 ({activeDay.remainingDays}일)
              </div>
              <div className="text-[12.5px] font-black font-mono tabular-nums">
                {activeDay.closingBags}
                {unitLabel}
              </div>
            </div>
          </div>

          {showCompare && activeBaseDay && (
            <div className="col-span-12 text-[10.5px] text-slate-500 flex items-center justify-between border-t border-slate-200/70 pt-1.5 mt-0.5">
              <span>
                미발주 시 기말:{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    activeBaseDay.closingBags < 0 ? 'text-rose-600' : 'text-slate-700'
                  }`}
                >
                  {activeBaseDay.closingBags.toLocaleString()}
                  {unitLabel}
                </strong>
              </span>
              <span>
                발주 효과:{' '}
                <strong className="font-mono tabular-nums text-indigo-700">
                  {activeDay.closingBags - activeBaseDay.closingBags >= 0 ? '+' : ''}
                  {(activeDay.closingBags - activeBaseDay.closingBags).toLocaleString()}
                  {unitLabel}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* ④ 재생 컨트롤 & 타임라인 스크러버 */}
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-bold transition cursor-pointer"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playing ? '일시정지' : frameIdx >= totalFrames - 1 ? '다시재생' : '재생'}</span>
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="shrink-0 p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition cursor-pointer"
            title="처음부터 재생"
            aria-label="처음부터 재생"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(0, totalFrames - 1)}
            step={1}
            value={frameIdx}
            onChange={(e) => {
              setPlaying(false);
              setFrameIdx(Number(e.target.value));
            }}
            className="flex-1 accent-indigo-600 cursor-pointer"
            aria-label="시뮬레이션 날짜 이동"
          />

          <div className="shrink-0 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            {([0.5, 1, 2] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-mono font-bold transition cursor-pointer ${
                  speed === sp ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ⑤ 로컬 AI(Ollama) 심층 진단 & 질문 패널 (접힘 기본, 외부 전송 ZERO) */}
      <div className="border-t border-slate-200 bg-slate-50/70">
        <button
          type="button"
          onClick={handleToggleAi}
          className="w-full px-3.5 py-2 flex items-center justify-between text-left hover:bg-slate-100/80 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-slate-800">
            <Bot className="w-3.5 h-3.5 text-indigo-600" />
            <span>로컬 AI 진단 · 질문하기</span>
            <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
              내 PC Ollama
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            {aiStatus.checked && (
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  aiStatus.available ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    aiStatus.available ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {aiStatus.available ? aiStatus.selectedModel : '미연결'}
              </span>
            )}
            {aiOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </span>
        </button>

        {aiOpen && (
          <div className="px-3.5 pb-3 pt-1 space-y-2.5">
            {aiStatus.loading ? (
              <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500 py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>PC Ollama 연결 상태 확인 중...</span>
              </div>
            ) : !aiStatus.available ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-900">
                <span>{aiStatus.reason || 'Ollama에 연결할 수 없습니다.'}</span>
                <button
                  type="button"
                  onClick={() => void checkLocalAi()}
                  className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 cursor-pointer"
                >
                  다시 확인
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      '이 발주량 적정한가?',
                      '과다/부족 구간 짚어줘',
                      '발주를 줄이거나 조정할 팁?',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={aiAsking}
                        onClick={() => void askLocalAi(preset)}
                        className="rounded-full border border-indigo-200 bg-white hover:bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 disabled:opacity-50 transition cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  {aiStatus.models.length > 1 && (
                    <select
                      value={aiStatus.selectedModel}
                      onChange={(e) =>
                        setAiStatus((prev) => ({ ...prev, selectedModel: e.target.value }))
                      }
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-indigo-400"
                      aria-label="Ollama 모델 선택"
                    >
                      {aiStatus.models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={aiQuestion}
                    onChange={(e) => setAiQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void askLocalAi();
                      }
                    }}
                    placeholder="예: 왜 이 요일에 발주가 몰려있어? / 내일 수주 +20%면 어때?"
                    disabled={aiAsking}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:bg-slate-100"
                  />
                  <button
                    type="button"
                    disabled={aiAsking}
                    onClick={() => void askLocalAi()}
                    className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white px-3 py-1.5 text-[12px] font-bold transition cursor-pointer"
                  >
                    {aiAsking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{aiAsking ? '분석 중' : '질문'}</span>
                  </button>
                </div>

                {aiError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-semibold text-rose-800">
                    {aiError}
                  </div>
                )}

                {aiAnswer && (
                  <div className="rounded-lg border border-indigo-100 bg-white px-3 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                      <span className="font-semibold text-slate-600 truncate">
                        Q. {aiAnswer.question}
                      </span>
                      <span className="shrink-0 ml-2 font-mono tabular-nums">
                        {aiAnswer.model} · {aiAnswer.elapsedSec}초
                      </span>
                    </div>
                    <div className="text-[12.5px] leading-relaxed text-slate-800 whitespace-pre-line">
                      {aiAnswer.text}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
