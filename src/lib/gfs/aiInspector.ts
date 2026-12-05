import prisma from '@/lib/prisma';
import { kstToday } from '@/lib/kst';
import { buildOrderSheet } from '@/lib/gfs/orderSheetBuilder';
import { planSplitDeliveries, DEFAULT_SPLIT_DELIVERY_CONFIG } from '@/lib/gfs/splitDelivery';
import { addDaysYmd } from '@/lib/gfs/orderCalc';
import { ProductionCostPipelineDBEngine } from '@/services/pipeline/ProductionCostPipelineDB';

export type CheckSeverity = 'ok' | 'warning' | 'danger';

export interface InspectorFinding {
  label: string;
  detail: string;
  meta?: string;
}

export interface InspectorCheckResult {
  id: string;
  category: '데이터 최신성' | '발주·BOM' | '재고·입고' | '파이프라인';
  title: string;
  status: CheckSeverity;
  summary: string;
  durationMs: number;
  count?: number;
  actionTabId?: string;
  actionLabel?: string;
  findings: InspectorFinding[];
}

export interface AiInspectorReport {
  runId: string;
  ranAt: string; // ISO string
  ranAtKst: string; // YYYY-MM-DD HH:mm:ss
  trigger: 'manual' | 'cron';
  triggeredBy: string;
  totalDurationMs: number;
  healthScore: number; // 0~100
  overallStatus: 'healthy' | 'warning' | 'critical';
  okCount: number;
  warningCount: number;
  dangerCount: number;
  aiBriefing: string;
  checks: InspectorCheckResult[];
}

export interface AiInspectorHistoryEntry {
  runId: string;
  ranAt: string;
  ranAtKst: string;
  trigger: 'manual' | 'cron';
  triggeredBy: string;
  healthScore: number;
  overallStatus: 'healthy' | 'warning' | 'critical';
  okCount: number;
  warningCount: number;
  dangerCount: number;
  totalDurationMs: number;
  aiBriefing: string;
}

export const SNAPSHOT_KEY_LATEST = 'ai_inspector_latest';
export const SNAPSHOT_KEY_HISTORY = 'ai_inspector_history';

function formatKstDateTime(d: Date): string {
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mi = String(kst.getUTCMinutes()).padStart(2, '0');
  const ss = String(kst.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  if (!fromYmd || !toYmd) return 999;
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

export async function runAiSystemInspection(options?: {
  trigger?: 'manual' | 'cron';
  triggeredBy?: string;
  persist?: boolean;
}): Promise<AiInspectorReport> {
  const startedAt = new Date();
  const startMs = Date.now();
  const today = kstToday();
  const trigger = options?.trigger || 'manual';
  const triggeredBy = options?.triggeredBy || (trigger === 'cron' ? 'AI 자동점검(Cron)' : '관리자');

  const checks: InspectorCheckResult[] = [];
  let latestSalesDate = today;

  // ---------------------------------------------------------------------------
  // 1. 데이터 최신성 점검 (수주 / 재고조사표 / 발주 / 입고 / 수불부)
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const [latestSales, latestSnap, latestPO, latestRcv, latestLedger] = await Promise.all([
        prisma.salesOrder.findFirst({
          where: { status: { not: '취소' } },
          orderBy: { orderDate: 'desc' },
          select: { orderDate: true, totalQty: true },
        }),
        prisma.inventorySnapshot.findFirst({
          orderBy: { snapshotDate: 'desc' },
          select: { snapshotDate: true },
        }),
        prisma.purchaseOrder.findFirst({
          where: { status: { notIn: ['취소', '발주취소'] } },
          orderBy: { orderDate: 'desc' },
          select: { orderDate: true, orderNo: true },
        }),
        prisma.receiving.findFirst({
          where: { status: { not: '취소' } },
          orderBy: { receivingDate: 'desc' },
          select: { receivingDate: true, receivingNo: true },
        }),
        prisma.materialLedger.findFirst({
          orderBy: { ledgerDate: 'desc' },
          select: { ledgerDate: true },
        }),
      ]);

      if (latestSales?.orderDate) latestSalesDate = latestSales.orderDate;

      const salesLag = diffDaysYmd(latestSales?.orderDate || '', today);
      const snapLag = diffDaysYmd(latestSnap?.snapshotDate || '', today);

      const findings: InspectorFinding[] = [
        {
          label: '최근 매출현황(수주)',
          detail: latestSales?.orderDate
            ? `${latestSales.orderDate} (${Number(latestSales.totalQty || 0).toLocaleString()}개)`
            : '등록 내역 없음',
          meta: salesLag <= 1 ? '최신' : `${salesLag}일 경과`,
        },
        {
          label: '최근 재고조사표 스냅샷',
          detail: latestSnap?.snapshotDate || '등록 내역 없음',
          meta: snapLag <= 2 ? '정상' : `${snapLag}일 경과`,
        },
        {
          label: '최근 자재 발주서',
          detail: latestPO?.orderDate ? `${latestPO.orderDate} (${latestPO.orderNo})` : '없음',
        },
        {
          label: '최근 자재 입고 / 수불부',
          detail: `입고 ${latestRcv?.receivingDate || '-'} · 수불 ${latestLedger?.ledgerDate || '-'}`,
        },
      ];

      let status: CheckSeverity = 'ok';
      let summary = `수주(${latestSales?.orderDate || '-'}) · 발주(${latestPO?.orderDate || '-'}) · 입고(${latestRcv?.receivingDate || '-'}) 최신 연동 정상`;
      if (salesLag > 2 || snapLag > 4) {
        status = 'warning';
        summary = `일부 기준 데이터 경과 확인 필요 (수주 ${salesLag}일 전 · 재고조사표 ${snapLag}일 전)`;
      }

      checks.push({
        id: 'freshness',
        category: '데이터 최신성',
        title: '일일 수주·재고·입고 최신화 상태',
        status,
        summary,
        durationMs: Date.now() - t0,
        actionTabId: 'sales-order-upload',
        actionLabel: '수주현황 보기',
        findings,
      });
    } catch (err: any) {
      checks.push({
        id: 'freshness',
        category: '데이터 최신성',
        title: '일일 수주·재고·입고 최신화 상태',
        status: 'danger',
        summary: `DB 조회 오류: ${err?.message || '알 수 없는 오류'}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2. 발주일수(targetOrderDays) 누락 점검
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const missingDays = await prisma.product.findMany({
        where: {
          category: { in: ['원재료', '부자재', '포장재'] },
          isUsed: true,
          status: '정상',
          targetOrderDays: { lte: 0 },
          bomDetailsAsChild: { some: {} },
        },
        select: { id: true, name: true, partner: { select: { name: true } } },
        take: 30,
      });

      const status: CheckSeverity = missingDays.length > 0 ? 'danger' : 'ok';
      checks.push({
        id: 'order_days',
        category: '발주·BOM',
        title: '품목별 발주일수(targetOrderDays) 누락 점검',
        status,
        count: missingDays.length,
        summary:
          missingDays.length === 0
            ? 'BOM 연결 활성 자재 전체에 발주일수가 정상 설정되어 있습니다.'
            : `BOM 연결 자재 ${missingDays.length}종의 발주일수가 0일입니다 (추천발주 0박스 위험).`,
        durationMs: Date.now() - t0,
        actionTabId: 'pur-mat-order-day',
        actionLabel: '자재발주 열기',
        findings: missingDays.slice(0, 15).map((p) => ({
          label: p.name,
          detail: p.partner?.name || '거래처 미지정',
          meta: '0일',
        })),
      });
    } catch (err: any) {
      checks.push({
        id: 'order_days',
        category: '발주·BOM',
        title: '품목별 발주일수(targetOrderDays) 누락 점검',
        status: 'danger',
        summary: `점검 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. BOM · 환산계수 무결성 점검
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const [badParams, dupBoms, activeBomCount] = await Promise.all([
        prisma.product.findMany({
          where: {
            category: { in: ['원재료', '부자재', '포장재'] },
            isUsed: true,
            status: '정상',
            OR: [{ boxQty: { lte: 0 } }, { bomDivisor: { lte: 0 } }, { bomMultiplier: { lte: 0 } }],
          },
          select: { id: true, name: true, boxQty: true, bomDivisor: true, bomMultiplier: true },
          take: 20,
        }),
        prisma.bomHeader.groupBy({
          by: ['parentProductId'],
          where: { isUsed: true },
          _count: { id: true },
          having: { id: { _count: { gt: 1 } } },
        }),
        prisma.bomHeader.count({ where: { isUsed: true } }),
      ]);

      const totalErrors = badParams.length + dupBoms.length;
      const findings: InspectorFinding[] = [
        ...badParams.map((b) => ({
          label: b.name,
          detail: `입수=${b.boxQty}, 분모=${b.bomDivisor}, 계수=${b.bomMultiplier}`,
          meta: '계수 오류',
        })),
        ...dupBoms.map((d) => ({
          label: `완제품 ID ${d.parentProductId}`,
          detail: `활성 BOM 헤더 ${d._count.id}개 중복`,
          meta: 'BOM 중복',
        })),
      ];

      checks.push({
        id: 'bom_integrity',
        category: '발주·BOM',
        title: 'BOM 중복 및 환산계수 무결성',
        status: totalErrors > 0 ? 'danger' : 'ok',
        count: totalErrors,
        summary:
          totalErrors === 0
            ? `활성 BOM ${activeBomCount}개 및 전 품목 입수·환산계수 오류 0건`
            : `환산계수 오류 ${badParams.length}건 · 중복 BOM ${dupBoms.length}건 발견`,
        durationMs: Date.now() - t0,
        actionTabId: 'master-bom-deploy',
        actionLabel: 'BOM 관리 열기',
        findings,
      });
    } catch (err: any) {
      checks.push({
        id: 'bom_integrity',
        category: '발주·BOM',
        title: 'BOM 중복 및 환산계수 무결성',
        status: 'danger',
        summary: `점검 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 4. 재고 건전성 점검 (활성 품목 음수 재고)
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const negInvs = await prisma.inventory.findMany({
        where: {
          currentQty: { lt: 0 },
          product: { isUsed: true, status: '정상' },
        },
        include: { product: { select: { name: true, warehouse: true } } },
        take: 20,
      });

      checks.push({
        id: 'inventory_health',
        category: '재고·입고',
        title: '활성 자재 음수(-) 재고 점검',
        status: negInvs.length > 0 ? 'danger' : 'ok',
        count: negInvs.length,
        summary:
          negInvs.length === 0
            ? '정상 운영 자재 중 음수(-) 재고 0건입니다.'
            : `정상 운영 자재 ${negInvs.length}건이 음수 재고 상태입니다. 재고 보정이 필요합니다.`,
        durationMs: Date.now() - t0,
        actionTabId: 'inv-stock-search',
        actionLabel: '재고조회 열기',
        findings: negInvs.map((n) => ({
          label: n.product.name,
          detail: `보관창고: ${n.product.warehouse || n.warehouse || '-'}`,
          meta: `${n.currentQty}`,
        })),
      });
    } catch (err: any) {
      checks.push({
        id: 'inventory_health',
        category: '재고·입고',
        title: '활성 자재 음수(-) 재고 점검',
        status: 'danger',
        summary: `점검 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 5. 장기 미입고 발주서 점검 (납기일 4일 이상 경과)
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const staleCutoff = addDaysYmd(today, -4);
      const stalePOs = await prisma.purchaseOrder.findMany({
        where: {
          status: { in: ['발주', '발주확정', '부분입고'] },
          deliveryDate: { lt: staleCutoff, not: '' },
        },
        include: { partner: { select: { name: true } } },
        orderBy: { deliveryDate: 'asc' },
        take: 20,
      });

      checks.push({
        id: 'pending_po',
        category: '재고·입고',
        title: '장기 미입고 방치 발주서 점검',
        status: stalePOs.length > 0 ? 'warning' : 'ok',
        count: stalePOs.length,
        summary:
          stalePOs.length === 0
            ? `납기일 4일 경과 미입고 발주서 0건 (기준일 ${staleCutoff} 이전)`
            : `납기일이 4일 이상 지난 미입고 발주서 ${stalePOs.length}건이 남아있습니다.`,
        durationMs: Date.now() - t0,
        actionTabId: 'pur-mat-order-day',
        actionLabel: '발주내역 확인',
        findings: stalePOs.map((po) => ({
          label: `${po.orderNo} (${po.partner?.name || '-'})`,
          detail: `발주일 ${po.orderDate} · 납기 ${po.deliveryDate}`,
          meta: po.status,
        })),
      });
    } catch (err: any) {
      checks.push({
        id: 'pending_po',
        category: '재고·입고',
        title: '장기 미입고 방치 발주서 점검',
        status: 'danger',
        summary: `점검 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. BOM 연결 활성 자재 단가(0원) 미입력 점검
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const zeroPriceMats = await prisma.product.findMany({
        where: {
          category: { in: ['원재료', '부자재', '포장재'] },
          isUsed: true,
          status: '정상',
          bomDetailsAsChild: { some: {} },
          prices: { none: { purchasePrice: { gt: 0 } } },
        },
        select: { id: true, name: true, partner: { select: { name: true } } },
        orderBy: { id: 'desc' },
        take: 30,
      });

      checks.push({
        id: 'zero_price',
        category: '발주·BOM',
        title: '활성 원부자재 구매단가(0원) 누락 점검',
        status: zeroPriceMats.length > 0 ? 'warning' : 'ok',
        count: zeroPriceMats.length,
        summary:
          zeroPriceMats.length === 0
            ? 'BOM 연결 활성 자재 전체에 구매단가가 입력되어 있습니다.'
            : `신규·활성 자재 ${zeroPriceMats.length}종의 구매단가가 0원입니다 (발주금액·원가 집계 누락).`,
        durationMs: Date.now() - t0,
        actionTabId: 'master-product-mgmt',
        actionLabel: '품목 마스터 열기',
        findings: zeroPriceMats.slice(0, 15).map((p) => ({
          label: p.name,
          detail: p.partner?.name || '거래처 미지정',
          meta: '0원',
        })),
      });
    } catch (err: any) {
      checks.push({
        id: 'zero_price',
        category: '발주·BOM',
        title: '활성 원부자재 구매단가(0원) 누락 점검',
        status: 'danger',
        summary: `점검 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. 발주시트 · 5대 기준 분할입고 파이프라인 드라이런
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const sheet = await buildOrderSheet({ targetDate: today });
      const splitPlan = planSplitDeliveries(sheet.rows as any, DEFAULT_SPLIT_DELIVERY_CONFIG);
      const ms = Date.now() - t0;

      checks.push({
        id: 'order_pipeline',
        category: '파이프라인',
        title: '스마트 발주시트 · 분할입고 엔진 검증',
        status: sheet.errors.length > 0 ? 'warning' : 'ok',
        count: sheet.rows.length,
        summary:
          sheet.errors.length === 0
            ? `정상 작동 (${(ms / 1000).toFixed(2)}초 · 활성 자재 ${sheet.rows.length}종 · 분할대상 ${splitPlan.splitItemCount}종)`
            : `경고 ${sheet.errors.length}건 발생 (${(ms / 1000).toFixed(2)}초)`,
        durationMs: ms,
        actionTabId: 'pur-mat-order-day',
        actionLabel: '스마트 발주 열기',
        findings: [
          { label: '발주 기준일 / BOM 기준일', detail: `${today} / ${sheet.liveBomDate || '-'}` },
          { label: '활성 자재 산출 건수', detail: `${sheet.rows.length}종 (휴면 ${sheet.dormantCount}종)` },
          { label: '분할입고 엔진 상태', detail: `분할 ${splitPlan.splitItemCount}종 · 이동 ${splitPlan.shiftedBoxesTotal}박스` },
          ...sheet.errors.map((e) => ({ label: '엔진 경고', detail: e, meta: '주의' })),
        ],
      });
    } catch (err: any) {
      checks.push({
        id: 'order_pipeline',
        category: '파이프라인',
        title: '스마트 발주시트 · 분할입고 엔진 검증',
        status: 'danger',
        summary: `발주 파이프라인 실행 실패: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 8. 생산·원가 원클릭 파이프라인 드라이런 (읽기 전용 검증)
  // ---------------------------------------------------------------------------
  {
    const t0 = Date.now();
    try {
      const pipeRes = await ProductionCostPipelineDBEngine.executePipeline(prisma as any, {
        orderDate: latestSalesDate,
        shift: '1편',
      });
      const ms = Date.now() - t0;

      checks.push({
        id: 'prod_pipeline',
        category: '파이프라인',
        title: '생산·FEFO·원가 파이프라인 드라이런',
        status: 'ok',
        count: pipeRes.workOrders?.length || 0,
        summary: `정상 완주 (${(ms / 1000).toFixed(2)}초 · 작업지시 ${pipeRes.workOrders?.length || 0}건 · FEFO 차감 ${pipeRes.materialDepletions?.length || 0}건)`,
        durationMs: ms,
        actionTabId: 'prod-work-order-status',
        actionLabel: '작업지시 현황',
        findings: [
          { label: '검증 기준 수주일', detail: `${latestSalesDate} (1편)` },
          { label: '산출 작업지시서', detail: `${pipeRes.workOrders?.length || 0}건` },
          { label: '산출 자재 FEFO 차감', detail: `${pipeRes.materialDepletions?.length || 0}건` },
        ],
      });
    } catch (err: any) {
      checks.push({
        id: 'prod_pipeline',
        category: '파이프라인',
        title: '생산·FEFO·원가 파이프라인 드라이런',
        status: 'danger',
        summary: `생산·원가 파이프라인 오류: ${err?.message || err}`,
        durationMs: Date.now() - t0,
        findings: [],
      });
    }
  }

  // Score & AI Briefing synthesis
  const okCount = checks.filter((c) => c.status === 'ok').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const dangerCount = checks.filter((c) => c.status === 'danger').length;
  const healthScore = Math.max(0, Math.min(100, 100 - dangerCount * 20 - warningCount * 5));
  const overallStatus: 'healthy' | 'warning' | 'critical' =
    dangerCount > 0 ? 'critical' : warningCount > 0 ? 'warning' : 'healthy';

  const issueTitles = checks
    .filter((c) => c.status !== 'ok')
    .map((c) => `${c.status === 'danger' ? '[긴급]' : '[주의]'} ${c.title}`);

  const aiBriefing =
    overallStatus === 'healthy'
      ? `전 항목(${okCount}/${checks.length}) 정상입니다. 발주·재고·BOM·생산 파이프라인 모두 이상 없이 안정적으로 운영 중입니다.`
      : overallStatus === 'warning'
      ? `치명적 오류는 없으나 주의 항목 ${warningCount}건이 있습니다: ${issueTitles.join(', ')}. 확인 후 보완을 권장합니다.`
      : `즉시 조치가 필요한 긴급 항목 ${dangerCount}건(주의 ${warningCount}건)이 감지되었습니다: ${issueTitles.join(', ')}.`;

  const report: AiInspectorReport = {
    runId: `INSP-${startedAt.getTime()}`,
    ranAt: startedAt.toISOString(),
    ranAtKst: formatKstDateTime(startedAt),
    trigger,
    triggeredBy,
    totalDurationMs: Date.now() - startMs,
    healthScore,
    overallStatus,
    okCount,
    warningCount,
    dangerCount,
    aiBriefing,
    checks,
  };

  if (options?.persist !== false) {
    try {
      await prisma.dashboardSnapshot.upsert({
        where: { key: SNAPSHOT_KEY_LATEST },
        update: { asOf: today, payload: report as any },
        create: { key: SNAPSHOT_KEY_LATEST, asOf: today, payload: report as any },
      });

      const histRow = await prisma.dashboardSnapshot.findUnique({ where: { key: SNAPSHOT_KEY_HISTORY } });
      let history: AiInspectorHistoryEntry[] = [];
      if (Array.isArray(histRow?.payload)) {
        history = histRow.payload as unknown as AiInspectorHistoryEntry[];
      }
      const entry: AiInspectorHistoryEntry = {
        runId: report.runId,
        ranAt: report.ranAt,
        ranAtKst: report.ranAtKst,
        trigger: report.trigger,
        triggeredBy: report.triggeredBy,
        healthScore: report.healthScore,
        overallStatus: report.overallStatus,
        okCount: report.okCount,
        warningCount: report.warningCount,
        dangerCount: report.dangerCount,
        totalDurationMs: report.totalDurationMs,
        aiBriefing: report.aiBriefing,
      };
      const updatedHistory = [entry, ...history].slice(0, 30);
      await prisma.dashboardSnapshot.upsert({
        where: { key: SNAPSHOT_KEY_HISTORY },
        update: { asOf: today, payload: updatedHistory as any },
        create: { key: SNAPSHOT_KEY_HISTORY, asOf: today, payload: updatedHistory as any },
      });
    } catch (saveErr) {
      console.error('AI Inspector snapshot persist error:', saveErr);
    }
  }

  return report;
}

export async function getLatestAiInspection(): Promise<{
  latest: AiInspectorReport | null;
  history: AiInspectorHistoryEntry[];
}> {
  const rows = await prisma.dashboardSnapshot.findMany({
    where: { key: { in: [SNAPSHOT_KEY_LATEST, SNAPSHOT_KEY_HISTORY] } },
  });
  let latest: AiInspectorReport | null = null;
  let history: AiInspectorHistoryEntry[] = [];
  for (const r of rows) {
    if (r.key === SNAPSHOT_KEY_LATEST && r.payload && typeof r.payload === 'object') {
      latest = r.payload as unknown as AiInspectorReport;
    }
    if (r.key === SNAPSHOT_KEY_HISTORY && Array.isArray(r.payload)) {
      history = r.payload as unknown as AiInspectorHistoryEntry[];
    }
  }
  return { latest, history };
}
