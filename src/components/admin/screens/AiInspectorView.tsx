'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Bot,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  Clock,
  CheckCircle2,
  ExternalLink,
  Activity,
  ChevronDown,
  ChevronUp,
  History,
  Sparkles,
  FileSpreadsheet,
} from 'lucide-react';
import { useTabs } from '@/context/TabContext';
import { getMenuItemById } from '@/config/menuConfig';
import { erpToast } from '@/context/ToastContext';
import { ExcelDiffPanel } from './ExcelDiffPanel';
import type {
  AiInspectorReport,
  AiInspectorHistoryEntry,
  InspectorCheckResult,
} from '@/lib/gfs/aiInspector';

export const AiInspectorView: React.FC = () => {
  const { openTab } = useTabs();
  const [latest, setLatest] = useState<AiInspectorReport | null>(null);
  const [history, setHistory] = useState<AiInspectorHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [categoryFilter, setCategoryFilter] = useState<string>('전체');
  const [activeMode, setActiveMode] = useState<'health' | 'excel_diff'>('health');

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/ai-inspector');
      const json = await res.json();
      if (json.success) {
        setLatest(json.latest || null);
        setHistory(Array.isArray(json.history) ? json.history : []);
        if (json.latest?.checks) {
          const autoExpand: Record<string, boolean> = {};
          for (const c of json.latest.checks as InspectorCheckResult[]) {
            if (c.status !== 'ok') autoExpand[c.id] = true;
          }
          setExpandedIds(autoExpand);
        }
      }
    } catch {
      erpToast.error('AI 점검 리포트를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleRunNow = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await fetch('/api/admin/ai-inspector', { method: 'POST' });
      const json = await res.json();
      if (json.success && json.latest) {
        setLatest(json.latest);
        setHistory(Array.isArray(json.history) ? json.history : []);
        const autoExpand: Record<string, boolean> = {};
        for (const c of json.latest.checks as InspectorCheckResult[]) {
          if (c.status !== 'ok') autoExpand[c.id] = true;
        }
        setExpandedIds(autoExpand);
        window.dispatchEvent(new CustomEvent('gfs-ai-inspector-updated', { detail: json.latest }));
        const toastMsg = `AI 시스템 점검 완료 (건강도 ${json.latest.healthScore}점 · ${(json.latest.totalDurationMs / 1000).toFixed(1)}초)`;
        if (json.latest.overallStatus === 'critical') erpToast.error(toastMsg);
        else if (json.latest.overallStatus === 'warning') erpToast.warning(toastMsg);
        else erpToast.success(toastMsg);
      } else {
        erpToast.error(json.error || 'AI 시스템 점검 실패');
      }
    } catch {
      erpToast.error('AI 시스템 점검 요청 중 오류가 발생했습니다.');
    } finally {
      setRunning(false);
    }
  };

  const handleOpenActionTab = (tabId?: string) => {
    if (!tabId) return;
    const item = getMenuItemById(tabId);
    if (item) openTab(item);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const scoreColor =
    !latest
      ? 'text-slate-400 bg-slate-100 border-slate-200'
      : latest.overallStatus === 'healthy'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : latest.overallStatus === 'warning'
      ? 'text-amber-700 bg-amber-50 border-amber-200'
      : 'text-rose-700 bg-rose-50 border-rose-200';

  const statusBadge = (status: 'ok' | 'warning' | 'danger') => {
    if (status === 'ok') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" />
          정상
        </span>
      );
    }
    if (status === 'warning') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
          <AlertTriangle className="w-3.5 h-3.5" />
          주의
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
        <AlertCircle className="w-3.5 h-3.5" />
        긴급
      </span>
    );
  };

  const filteredChecks = (latest?.checks || []).filter(
    (c) => categoryFilter === '전체' || c.category === categoryFilter
  );

  return (
    <div className="h-full overflow-y-auto bg-slate-50/70 p-4 sm:p-6 space-y-5">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Bot className="w-6 h-6 text-emerald-400" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[19px] font-black text-slate-900 tracking-tight">
                AI 시스템 점검관
              </h1>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                <Sparkles className="w-3 h-3" />
                매일 오전 08:00 자동점검
              </span>
            </div>
            <p className="text-[13px] text-slate-600 leading-relaxed">
              {latest
                ? latest.aiBriefing
                : '아직 실행된 점검 기록이 없습니다. 우측 버튼을 눌러 첫 전체 시스템 점검을 실행해 보세요.'}
            </p>
            {latest && (
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[12px] text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  최근 점검: <strong className="text-slate-700">{latest.ranAtKst}</strong>
                </span>
                <span>·</span>
                <span>
                  실행: <strong className="text-slate-700">{latest.triggeredBy}</strong> (
                  {latest.trigger === 'cron' ? '자동' : '수동'})
                </span>
                <span>·</span>
                <span>소요: {(latest.totalDurationMs / 1000).toFixed(2)}초</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {latest && (
            <div
              className={`px-4 py-2 rounded-2xl border text-center min-w-[100px] ${scoreColor}`}
            >
              <div className="text-[10.5px] font-bold opacity-80">시스템 건강도</div>
              <div className="text-[24px] font-black leading-tight tabular-nums">
                {latest.healthScore}
                <span className="text-[12px] font-bold ml-0.5">점</span>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleRunNow}
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-[13.5px] shadow-sm transition cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${running ? 'animate-spin' : ''}`} />
            {running ? '전체 점검 중...' : '지금 전체 점검 실행'}
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveMode('health')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-black transition cursor-pointer ${
            activeMode === 'health'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          시스템 건강 점검 (8대 항목)
        </button>
        <button
          type="button"
          onClick={() => setActiveMode('excel_diff')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-black transition cursor-pointer ${
            activeMode === 'excel_diff'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          엑셀 vs ERP 자동 대조
        </button>
      </div>

      {activeMode === 'excel_diff' ? (
        <ExcelDiffPanel onSynced={handleRunNow} />
      ) : (
      <>
      {/* KPI Strip */}
      {latest && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11.5px] font-bold text-slate-500">정상 항목</div>
              <div className="text-[22px] font-black text-emerald-600 tabular-nums">
                {latest.okCount}
                <span className="text-[12px] text-slate-400 font-bold ml-1">
                  / {latest.checks.length}
                </span>
              </div>
            </div>
            <ShieldCheck className="w-7 h-7 text-emerald-500/80" />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11.5px] font-bold text-slate-500">주의 항목</div>
              <div className="text-[22px] font-black text-amber-600 tabular-nums">
                {latest.warningCount}
              </div>
            </div>
            <AlertTriangle className="w-7 h-7 text-amber-500/80" />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11.5px] font-bold text-slate-500">긴급 오류</div>
              <div className="text-[22px] font-black text-rose-600 tabular-nums">
                {latest.dangerCount}
              </div>
            </div>
            <AlertCircle className="w-7 h-7 text-rose-500/80" />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[11.5px] font-bold text-slate-500">전체 점검 속도</div>
              <div className="text-[22px] font-black text-slate-800 tabular-nums">
                {(latest.totalDurationMs / 1000).toFixed(1)}
                <span className="text-[12px] text-slate-400 font-bold ml-0.5">초</span>
              </div>
            </div>
            <Activity className="w-7 h-7 text-indigo-500/80" />
          </div>
        </div>
      )}

      {/* Category Filter + Check Cards */}
      {loading && !latest ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 text-[13.5px]">
          AI 점검 리포트를 불러오는 중입니다...
        </div>
      ) : latest ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-black text-slate-800">
              세부 점검 항목 ({filteredChecks.length})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {['전체', '데이터 최신성', '발주·BOM', '재고·입고', '파이프라인'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-bold transition cursor-pointer border ${
                    categoryFilter === cat
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {filteredChecks.map((check) => {
              const isOpen = !!expandedIds[check.id];
              const borderClass =
                check.status === 'danger'
                  ? 'border-rose-300 bg-rose-50/20'
                  : check.status === 'warning'
                  ? 'border-amber-200 bg-amber-50/20'
                  : 'border-slate-200 bg-white';
              return (
                <div
                  key={check.id}
                  className={`rounded-2xl border p-4 shadow-2xs transition ${borderClass}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          {check.category}
                        </span>
                        {statusBadge(check.status)}
                        <span className="text-[11px] text-slate-400 font-mono">
                          {check.durationMs}ms
                        </span>
                      </div>
                      <h3 className="text-[14.5px] font-black text-slate-900">{check.title}</h3>
                      <p className="text-[12.5px] text-slate-600 leading-relaxed">{check.summary}</p>
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex items-center justify-between gap-2">
                    {check.findings.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(check.id)}
                        className="inline-flex items-center gap-1 text-[12px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        {isOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                        상세 내역 {check.findings.length}건 {isOpen ? '접기' : '보기'}
                      </button>
                    ) : (
                      <span className="text-[11.5px] text-slate-400">특이사항 없음</span>
                    )}

                    {check.actionTabId && (
                      <button
                        type="button"
                        onClick={() => handleOpenActionTab(check.actionTabId)}
                        className="inline-flex items-center gap-1 text-[12px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                      >
                        {check.actionLabel || '화면 열기'}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {isOpen && check.findings.length > 0 && (
                    <div className="mt-2.5 bg-white/90 rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-56 overflow-y-auto">
                      {check.findings.map((f, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 truncate">{f.label}</div>
                            <div className="text-slate-500 text-[11.5px] truncate">{f.detail}</div>
                          </div>
                          {f.meta && (
                            <span className="shrink-0 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px] font-bold">
                              {f.meta}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Inspection History */}
      {history.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h2 className="text-[14px] font-black text-slate-800">
              최근 AI 점검 이력 (최대 30건)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left">점검 일시 (KST)</th>
                  <th className="px-3 py-2.5 text-center">구분</th>
                  <th className="px-3 py-2.5 text-left">실행자</th>
                  <th className="px-3 py-2.5 text-center">건강도</th>
                  <th className="px-3 py-2.5 text-center">정상 / 주의 / 긴급</th>
                  <th className="px-3 py-2.5 text-right">소요</th>
                  <th className="px-4 py-2.5 text-left">AI 요약</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.runId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">
                      {h.ranAtKst}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          h.trigger === 'cron'
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {h.trigger === 'cron' ? '자동' : '수동'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{h.triggeredBy}</td>
                    <td className="px-3 py-2 text-center font-black tabular-nums">
                      <span
                        className={
                          h.overallStatus === 'healthy'
                            ? 'text-emerald-600'
                            : h.overallStatus === 'warning'
                            ? 'text-amber-600'
                            : 'text-rose-600'
                        }
                      >
                        {h.healthScore}점
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center font-mono whitespace-nowrap">
                      <span className="text-emerald-600 font-bold">{h.okCount}</span> /{' '}
                      <span className="text-amber-600 font-bold">{h.warningCount}</span> /{' '}
                      <span className="text-rose-600 font-bold">{h.dangerCount}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-500 whitespace-nowrap">
                      {(h.totalDurationMs / 1000).toFixed(1)}s
                    </td>
                    <td className="px-4 py-2 text-slate-600 max-w-md truncate">{h.aiBriefing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
};
