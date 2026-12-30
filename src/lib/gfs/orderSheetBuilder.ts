import prisma from '@/lib/prisma';
import { kstToday } from '@/lib/kst';
import { normName } from '@/lib/gfs/canonical';
import { isExcludedFromOrder, parseLeadTimeDays } from '@/lib/gfs/orderCalc';
import { getExcelSheetOrderIndex } from '@/lib/gfs/excelOrderSequence';
import { CANONICAL_SURVEY_ITEMS, SURVEY_WAREHOUSES } from '@/lib/gfs/surveyShelfOrder';
import { getLiveBomUsageMap, LiveBomUsageMap } from '@/lib/gfs/liveUsage';
import { analyzeDormantMaterials, DormantAnalysisResult } from '@/lib/gfs/dormantMaterials';
import { getOrderSheetChangeoverMap, type OrderSheetChangeoverMeta } from '@/lib/gfs/menuChangeover';
import { pickLatestValidPrice, normalizeDateYmd } from '@/lib/gfs/bomMatch';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import {
  normalizePackUnit,
  pickLatestValidPurchasePrice,
  resolveBagPrice,
  calcBoxPrice,
  isBagUnitLabel,
  toBoxQty,
} from '@/lib/gfs/pricing';

export interface OrderSheetBuildResult {
  rows: any[];
  suppliers: string[];
  checkDate: string;
  auditCount: number;
  rowCount: number;
  liveBomDate: string;
  liveBomBasisNote?: string;
  liveBomWeekdayFactors?: number[];
  liveBomWeekdayNote?: string;
  liveBomCount: number;
  dormantDays: number;
  dormantCount: number;
  unlinkedDormantCount: number;
  dormantLatestOrderDate: string;
  dormantLatestSnapDate: string;
  latestSnapDate: string;
  elapsedProdDays: number;
  orderFile: string;
  masterSource: string;
  auditFile: null;
  errors: string[];
}

/**
 * GFS 발주 시트 정본 빌더
 * - order-sheet API 및 대시보드 금일 예상 발주량 계산에서 공용으로 사용
 */
export async function buildOrderSheet(params?: {
  targetDate?: string;
  dormantDays?: number;
}): Promise<OrderSheetBuildResult> {
  const rawDate = params?.targetDate || '';
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
  const rawDormant = params?.dormantDays;
  const parsedDormant = rawDormant !== undefined && rawDormant !== null ? Number(rawDormant) : 14;
  const dormantDays = Number.isFinite(parsedDormant)
    ? Math.max(0, Math.min(90, Math.round(parsedDormant)))
    : 14;
  const todayKst = kstToday();
  const checkDate = targetDate || todayKst;
  const errors: string[] = [];

  const histCutoffMs = new Date(`${checkDate}T00:00:00Z`).getTime() - 35 * 24 * 60 * 60 * 1000;
  const histCutoffDate = Number.isFinite(histCutoffMs)
    ? new Date(histCutoffMs).toISOString().slice(0, 10)
    : '';

  // 1 & 2. 품목 마스터 + 실시간 BOM + 휴면분석 + 기발주 PO + 최근 35일 입고이력 + 메뉴전환 오버레이 동시 병렬 조회
  const [productsOutcome, bomOutcome, dormantOutcome, pendingOutcome, recentRcvsOutcome, changeoverOutcome] =
    await Promise.allSettled([
      prisma.product.findMany({
        where: {
          isUsed: true,
          category: { notIn: ['완성품', '반제품'] },
        },
        include: {
          partner: true,
          prices: {
            orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            take: 10,
            select: { id: true, effectiveDate: true, purchasePrice: true, deliveryPrice: true },
          },
          inventories: true,
        },
        orderBy: { productCode: 'asc' },
      }),
      getLiveBomUsageMap(targetDate),
      analyzeDormantMaterials(checkDate, dormantDays),
      prisma.purchaseOrderDetail.findMany({
        where: {
          remainQty: { gt: 0 },
          purchaseOrder: {
            status: { notIn: ['발주취소', '취소', '입고완료'] },
          },
        },
        select: {
          id: true,
          purchaseOrderId: true,
          productId: true,
          productCode: true,
          productName: true,
          unit: true,
          orderQty: true,
          receivedQty: true,
          remainQty: true,
          purchaseOrder: {
            select: { orderNo: true, orderDate: true, deliveryDate: true, status: true, remark: true },
          },
          product: {
            select: { unit: true },
          },
        },
      }),
      prisma.receivingDetail.findMany({
        where: {
          receivedQty: { gt: 0 },
          receiving: {
            status: { not: '취소' },
            ...(histCutoffDate ? { receivingDate: { gte: histCutoffDate, lte: checkDate } } : {}),
          },
        },
        select: {
          productId: true,
          receivedQty: true,
          unit: true,
          boxQty: true,
          receiving: { select: { receivingDate: true } },
        },
      }),
      getOrderSheetChangeoverMap(checkDate),
    ]);

  if (productsOutcome.status !== 'fulfilled') {
    throw productsOutcome.reason;
  }
  const products = productsOutcome.value;

  let liveBomUsage: LiveBomUsageMap | null = null;
  if (bomOutcome.status === 'fulfilled') {
    liveBomUsage = bomOutcome.value;
  } else {
    errors.push(
      `실시간 BOM 일사용량 산출 연동 실패(기준 일사용량 폴백): ${bomOutcome.reason?.message || bomOutcome.reason}`
    );
  }
  let dormantAnalysis: DormantAnalysisResult | null = null;
  if (dormantOutcome.status === 'fulfilled') {
    dormantAnalysis = dormantOutcome.value;
  } else {
    errors.push(
      `비수주·휴면 재고 교차 분석 실패(전체 표시): ${dormantOutcome.reason?.message || dormantOutcome.reason}`
    );
  }
  const changeoverMap: Map<number, OrderSheetChangeoverMeta> =
    changeoverOutcome.status === 'fulfilled' ? changeoverOutcome.value : new Map();

  // 3. DB에서 현재 미입고 상태인 '기발주(Pending PO)' 내역 실시간 일괄 조회
  type PendingPoDetailItem = {
    detailId: number;
    purchaseOrderId: number;
    orderNo: string;
    orderDate: string;
    deliveryDate: string;
    orderQty: number;
    receivedQty: number;
    remainQty: number;
    unit: string;
    status: string;
    remark?: string;
  };
  type PendingPoInfo = {
    remainBoxes: number;
    remainDirectBags: number;
    orderBoxes: number;
    orderNos: string[];
    latestOrderDate: string;
    details: PendingPoDetailItem[];
  };
  const pendingById = new Map<number, PendingPoInfo>();
  const pendingByCode = new Map<string, PendingPoInfo>();
  const pendingByNorm = new Map<string, PendingPoInfo>();
  const addPending = <K,>(
    m: Map<K, PendingPoInfo>,
    key: K,
    qty: number,
    orderQty: number,
    unit: string,
    orderNo: string,
    orderDate: string,
    detailItem: PendingPoDetailItem
  ) => {
    const cur = m.get(key) || {
      remainBoxes: 0,
      remainDirectBags: 0,
      orderBoxes: 0,
      orderNos: [],
      latestOrderDate: '',
      details: [],
    };
    const uNorm = String(unit || '').trim().toLowerCase();
    const baseUnitNorm = String((detailItem as any).baseUnit || '').trim().toLowerCase();
    const isPoPackForWeightItem = uNorm === '포' && (baseUnitNorm === 'kg' || baseUnitNorm === 'g');
    if (isBagUnitLabel(unit) && !isPoPackForWeightItem) {
      cur.remainDirectBags += qty;
    } else {
      cur.remainBoxes += qty;
    }
    cur.orderBoxes += orderQty;
    if (orderNo && !cur.orderNos.includes(orderNo)) cur.orderNos.push(orderNo);
    if (!cur.latestOrderDate || orderDate > cur.latestOrderDate) cur.latestOrderDate = orderDate;
    cur.details.push(detailItem);
    m.set(key, cur);
  };

  const latestSnapDate = normalizeDateYmd(dormantAnalysis?.latestSnapDate || '');
  const canonicalSurveyNorms = new Set<string>();
  for (const wh of SURVEY_WAREHOUSES) {
    for (const item of CANONICAL_SURVEY_ITEMS[wh]) {
      const n = normName(item.name);
      if (n) canonicalSurveyNorms.add(n);
    }
  }
  const latestSurveyIds = new Set<number>();
  if (latestSnapDate) {
    try {
      const snapRows = await prisma.inventorySnapshot.findMany({
        where: { snapshotDate: latestSnapDate },
        select: { productId: true },
      });
      for (const s of snapRows) {
        if (s.productId) latestSurveyIds.add(s.productId);
      }
    } catch (e: any) {
      errors.push(`최신 재고조사표 정본 조회 실패: ${e?.message || e}`);
    }
  }
  let elapsedProdDays = 0;
  // 최신 재고조사일(latestSnapDate) 이후 ~ 발주기준일(checkDate) 사이에 입고 등록된 내역 중,
  // 나중에 과거일자 재고조사표가 업로드되면서 Inventory.currentQty가 덮어씌워져 유실된 당일 입고분을 보정하기 위한 맵
  const postSnapReceivingsByProductId = new Map<number, Array<{ qty: number; unit: string; boxQty: number; createdAtMs: number }>>();
  if (latestSnapDate && checkDate && latestSnapDate < checkDate) {
    try {
      const [postSnapOrders, postSnapRecDetails] = await Promise.all([
        prisma.salesOrder.findMany({
          where: { orderDate: { gt: latestSnapDate, lte: checkDate }, status: { not: '취소' } },
          select: { orderDate: true },
        }),
        prisma.receivingDetail.findMany({
          where: {
            receiving: {
              receivingDate: { gt: latestSnapDate, lte: checkDate },
              status: { not: '취소' },
            },
          },
          select: {
            productId: true,
            receivedQty: true,
            unit: true,
            boxQty: true,
            remark: true,
            receiving: { select: { createdAt: true, remark: true } },
          },
        }),
      ]);
      const distinctOrderDays = new Set(
        postSnapOrders.map((o) => normalizeDateYmd(o.orderDate)).filter(Boolean)
      );
      elapsedProdDays = Math.min(2, distinctOrderDays.size);

      for (const rd of postSnapRecDetails) {
        if (!rd.productId || !(Number(rd.receivedQty) > 0)) continue;
        // [재고가산제외] 전표는 원래 실재고에 가산하지 않은 전표이므로 스냅샷 덮어쓰기 보정에서 제외 (이중계상 방지)
        if (
          String(rd.remark || '').includes('[재고가산제외]') ||
          String(rd.receiving?.remark || '').includes('[재고가산제외]')
        ) {
          continue;
        }
        const createdAtMs = rd.receiving?.createdAt ? new Date(rd.receiving.createdAt).getTime() : 0;
        if (!createdAtMs) continue;
        const arr = postSnapReceivingsByProductId.get(rd.productId) || [];
        arr.push({
          qty: Number(rd.receivedQty) || 0,
          unit: rd.unit || 'box',
          boxQty: Number(rd.boxQty) || 0,
          createdAtMs,
        });
        postSnapReceivingsByProductId.set(rd.productId, arr);
      }
    } catch (snapLagErr: any) {
      errors.push(`경과 생산일수/당일입고 조회 실패: ${snapLagErr?.message || snapLagErr}`);
    }
  }

  if (pendingOutcome.status === 'fulfilled') {
    const activePendingDetails = pendingOutcome.value;

    const cutoffMs = new Date(`${checkDate}T00:00:00Z`).getTime() - 7 * 24 * 60 * 60 * 1000;
    const pendingCutoffDate = Number.isFinite(cutoffMs)
      ? new Date(cutoffMs).toISOString().slice(0, 10)
      : '';

    for (const d of activePendingDetails) {
      const orderNo = d.purchaseOrder?.orderNo || '';
      const orderDate = normalizeDateYmd(d.purchaseOrder?.orderDate || '');
      const deliveryDate = normalizeDateYmd(d.purchaseOrder?.deliveryDate || '');
      if (pendingCutoffDate && orderDate && orderDate < pendingCutoffDate) continue;
      // 매일 오후 5시 재고조사 정리 기준: 최신 재고조사일 당일까지 입고예정이었던 발주건은 이미 현재고에 반영된 것으로 간주
      if (latestSnapDate && deliveryDate && deliveryDate <= latestSnapDate) continue;
      const qty = d.remainQty > 0 ? d.remainQty : d.orderQty;
      const unit = d.unit || 'box';
      const detailItem: PendingPoDetailItem = {
        detailId: d.id,
        purchaseOrderId: d.purchaseOrderId,
        orderNo,
        orderDate,
        deliveryDate,
        orderQty: Number(d.orderQty) || 0,
        receivedQty: Number(d.receivedQty) || 0,
        remainQty: Number(qty) || 0,
        unit,
        status: d.purchaseOrder?.status || '발주',
        remark: d.purchaseOrder?.remark || '',
        baseUnit: d.product?.unit || '',
      } as any;
      if (d.productId) addPending(pendingById, d.productId, qty, d.orderQty, unit, orderNo, orderDate, detailItem);
      else if (d.productCode) addPending(pendingByCode, d.productCode, qty, d.orderQty, unit, orderNo, orderDate, detailItem);
      else {
        const norm = normName(d.productName);
        if (norm) addPending(pendingByNorm, norm, qty, d.orderQty, unit, orderNo, orderDate, detailItem);
      }
    }
  } else {
    errors.push(
      `DB 기발주 미입고 내역 연동 실패: ${pendingOutcome.reason?.message || pendingOutcome.reason}`
    );
  }

  // 3-B. 최근 35일 실제 입고 이력 기반 품목별 1회 입고량(P80/최대) 집계 (분할입고 자동 상한 근거)
  const histRcvByProductId = new Map<number, number[]>();
  if (recentRcvsOutcome.status === 'fulfilled') {
    const recentRcvs = recentRcvsOutcome.value;
    // 동일 일자 + 동일 품목은 합산하여 1일 입고 박스 수로 집계
    const dailyProdBoxes = new Map<string, { productId: number; boxes: number }>();
    for (const r of recentRcvs) {
      if (!r.productId || !(Number(r.receivedQty) > 0)) continue;
      const dt = normalizeDateYmd(r.receiving?.receivingDate || '') || 'unknown';
      const qtyNum = Number(r.receivedQty) || 0;
      const bq = Number(r.boxQty) || 0;
      const boxes = isBagUnitLabel(r.unit || '') && bq > 1 ? Math.ceil(qtyNum / bq) : Math.ceil(qtyNum);
      if (boxes <= 0) continue;
      const key = `${r.productId}::${dt}`;
      const cur = dailyProdBoxes.get(key) || { productId: r.productId, boxes: 0 };
      cur.boxes += boxes;
      dailyProdBoxes.set(key, cur);
    }
    for (const entry of dailyProdBoxes.values()) {
      const arr = histRcvByProductId.get(entry.productId) || [];
      arr.push(entry.boxes);
      histRcvByProductId.set(entry.productId, arr);
    }
  } else {
    errors.push(
      `최근 입고실적 P80 집계 실패: ${recentRcvsOutcome.reason?.message || recentRcvsOutcome.reason}`
    );
  }

  const suppliersSet = new Set<string>();
  const rows: any[] = [];

  for (const p of products) {
    const name = p.name || p.productCode;
    const norm = normName(name);
    const code = p.productCode || '';

    const liveBomVal = liveBomUsage
      ? liveBomUsage.byProductId.get(p.id) ?? (code ? liveBomUsage.byProductCode.get(code) : undefined)
      : undefined;
    const isBomDriven = liveBomVal !== undefined && Number(liveBomVal) > 0;

    // '발주제외'(재고조사표 제외 포함) 및 종료 상태 품목은 발주 목록에서 완전히 제외
    // (다시 사용하려면 [삭제복구] 또는 제품 마스터에서 '정상'으로 복구)
    if (isTerminalProductStatus(p.status)) continue;
    if (isExcludedFromOrder(name, checkDate)) continue;
    const discDate = p.discontinuedDate ? normalizeDateYmd(p.discontinuedDate) : '';
    if (discDate && checkDate >= discDate) continue;

    const invs = p.inventories || [];

    if (invs.length === 0 && !isBomDriven && !(Number(p.targetOrderDays) > 0)) continue;

    const pack = normalizePackUnit(p.boxQty);
    const current = invs.reduce((s, i) => s + (Number(i.currentQty) || 0), 0);
    const surveyDaily = invs.reduce((mx, i) => Math.max(mx, Number(i.dailyUsage) || 0), 0);
    const baseIncoming = invs.reduce((s, i) => s + (Number((i as any).inQty) || 0), 0);
    const primaryInv = invs.find((i) => i.warehouse === p.warehouse) || invs[0];

    const targetDays = Number(p.targetOrderDays) > 0 ? Number(p.targetOrderDays) : 0;
    const baseDailyUsage = isBomDriven ? Number(liveBomVal) : surveyDaily;

    const supplier = p.partner?.name || p.warehouse || primaryInv?.warehouse || '기타';
    if (supplier) suppliersSet.add(supplier);

    const poInfo =
      pendingById.get(p.id) ||
      (code ? pendingByCode.get(code) : undefined) ||
      (norm ? pendingByNorm.get(norm) : undefined);
    const rawBoxes = poInfo?.remainBoxes || 0;
    const directBags = poInfo?.remainDirectBags || 0;
    const pendingBoxes = rawBoxes + (directBags > 0 ? toBoxQty(directBags, pack) : 0);
    const pendingBags = rawBoxes * pack + directBags;

    // 당일 입고 업로드 후 과거일자 재고조사표가 재업로드되어 현재고에서 덮어씌워진 당일 입고분 자동 보정 (이중합산 방지: 30초 이상 이후 갱신된 경우만)
    let postSnapWipedReceivingBags = 0;
    const postRecs = postSnapReceivingsByProductId.get(p.id);
    if (postRecs && postRecs.length > 0 && invs.length > 0) {
      const invUpdatedMs = invs.reduce(
        (mx, i) => Math.max(mx, i.updatedAt ? new Date(i.updatedAt).getTime() : 0),
        0
      );
      for (const rec of postRecs) {
        if (invUpdatedMs - rec.createdAtMs > 30_000) {
          const recPack = normalizePackUnit(pack || rec.boxQty);
          postSnapWipedReceivingBags += isBagUnitLabel(rec.unit) ? rec.qty : rec.qty * recPack;
        }
      }
    }
    const totalIncoming = baseIncoming + postSnapWipedReceivingBags + pendingBags;

    const masterBagPrice =
      pickLatestValidPurchasePrice(p.prices as any) ||
      Number(pickLatestValidPrice(p.prices as any)?.purchasePrice) ||
      0;
    const invValidPrice =
      Number(primaryInv?.unitPrice) > 0
        ? Number(primaryInv?.unitPrice)
        : invs.reduce((best, i) => (best > 0 ? best : Number(i.unitPrice) || 0), 0);
    const unitPrice = resolveBagPrice({
      masterBagPrice,
      invUnitPrice: invValidPrice,
    });
    const boxPrice = calcBoxPrice(unitPrice, pack);

    const isReplacedSpam =
      name.includes('스팸(340g*20캔)') || (name.includes('스팸') && supplier.includes('튀김실'));
    const isReplacedRoastedKim =
      p.id === 298 || (name.includes('구운롤김') && name.includes('600매'));
    const isReplacedItem = isReplacedSpam || isReplacedRoastedKim;
    const replacementNote = isReplacedSpam
      ? '고미트햄(한성) 대체 완료 (스팸 발주 영구 중단)'
      : isReplacedRoastedKim
      ? '만전 점보롤김(450매*8롤) 대체 완료 (구운롤김 발주 중단)'
      : undefined;
    const hasPendingPo = rawBoxes > 0 || directBags > 0;
    const activity = dormantAnalysis ? dormantAnalysis.getInfo(p.id, name) : null;
    // 최근 dormantDays 이내 신규 등록된 신메뉴/신규 자재는 비수주 휴면으로 숨기지 않고 발주 화면에 즉시 노출
    const createdMs = p.createdAt ? new Date(p.createdAt).getTime() : 0;
    const isRecentlyCreated =
      dormantDays > 0 &&
      createdMs > 0 &&
      Date.now() - createdMs <= dormantDays * 24 * 60 * 60 * 1000;
    const isDormant = Boolean(activity?.isDormant && !isBomDriven && !hasPendingPo && !isRecentlyCreated);
    const dormantTier: 'active' | 'dormant' | 'unlinked_dormant' = isDormant
      ? activity?.dormantTier || 'dormant'
      : 'active';
    const suppressedSurveyDailyUsage = isDormant && !isBomDriven && surveyDaily > 0 ? surveyDaily : 0;
    const effectiveDailyUsage = isReplacedItem || isDormant ? 0 : Number(baseDailyUsage) || 0;
    const effectiveBoxesBase = isReplacedItem ? 0 : Math.floor(current / pack);
    const stockDays = effectiveDailyUsage > 0 ? Math.round((current / effectiveDailyUsage) * 10) / 10 : null;

    // 메뉴 전환/단종 오버레이 적용 (리뉴얼 미확인은 발주량 변경 없이 경고 배지만 부착!)
    const co = changeoverMap.get(p.id) || null;
    let adjustedTargetDays = targetDays;
    if (co && !isReplacedItem && !isDormant && targetDays > 0) {
      if (co.bucket === 'delete_exclusive' || co.bucket === 'renewal_phaseout') {
        adjustedTargetDays = Math.min(targetDays, Math.max(0, co.remainingDays));
      } else if (co.bucket === 'shared_change' && co.dropPct > 0) {
        const preDays = Math.min(targetDays, Math.max(0, co.remainingDays));
        const postDays = Math.max(0, targetDays - preDays);
        if (postDays > 0) {
          const keepRatio = Math.max(0, 1 - co.dropPct / 100);
          adjustedTargetDays = Math.round((preDays + postDays * keepRatio) * 10) / 10;
        }
      }
    }

    const histArr = (histRcvByProductId.get(p.id) || []).slice().sort((a, b) => a - b);
    const historicalRcvCount = histArr.length;
    const historicalP80Boxes =
      historicalRcvCount > 0
        ? histArr[Math.min(historicalRcvCount - 1, Math.floor(historicalRcvCount * 0.8))]
        : 0;
    const historicalMaxBoxes = historicalRcvCount > 0 ? histArr[historicalRcvCount - 1] : 0;

    rows.push({
      id: p.id,
      productId: p.id,
      supplier,
      name,
      unit: p.unit || '봉',
      norm,
      boxesBase: effectiveBoxesBase,
      packUnit: pack,
      packUnitAudit: pack,
      days: adjustedTargetDays,
      targetOrderDays: adjustedTargetDays,
      baseTargetOrderDays: targetDays,
      changeover: co
        ? {
            bucket: co.bucket,
            cutoffDate: co.cutoffDate,
            remainingDays: co.remainingDays,
            label: co.label,
            detail: co.detail,
            dropPct: co.dropPct,
            adjustedTargetDays: co.adjustedTargetDays ?? null,
            maxBoxesToCutoff: co.maxBoxesToCutoff ?? null,
            cancelPoCount: co.cancelPoCount,
            cancelPoNos: co.cancelPoNos,
            cancelValue: co.cancelValue,
            excessValue: co.excessValue,
            moqWasteBoxes: co.moqWasteBoxes,
          }
        : null,
      dailyUsage: effectiveDailyUsage,
      isBomDriven,
      usageSource: isBomDriven ? 'BOM실시간' : '기준소진량',
      liveBomUsage: liveBomVal ?? null,
      surveyDailyUsage: surveyDaily,
      suppressedSurveyDailyUsage,
      simWeekdayUsages: liveBomUsage?.simWeekdayUsageByProductId?.get(p.id),
      simTargetDateActualUsage: liveBomUsage?.simTargetDateUsageByProductId?.get(p.id),
      isDormant,
      dormantTier,
      activeBomCount: activity?.activeBomCount ?? 0,
      lastBomOrderDate: activity?.lastBomOrderDate || '',
      lastSnapDecreaseDate: activity?.lastSnapDecreaseDate || '',
      incoming: totalIncoming,
      baseIncoming,
      pendingBoxes,
      pendingOrderNos: poInfo?.orderNos || [],
      pendingDetails: (poInfo?.details || [])
        .slice()
        .sort((a, b) => (a.deliveryDate || '9999').localeCompare(b.deliveryDate || '9999') || (a.orderDate || '').localeCompare(b.orderDate || '')),
      latestOrderDate: poInfo?.latestOrderDate || '',
      currentStock: current,
      bagPrice: unitPrice,
      purchasePrice: unitPrice,
      boxPrice,
      stockDays,
      warehouse: p.warehouse || primaryInv?.warehouse || '',
      vendor: p.partner?.name || '',
      partnerId: p.partnerId || '',
      orderDay: p.partner?.orderDay || '월화수목금',
      orderMethod: p.partner?.orderMethod || '',
      partnerRemark: p.partner?.remark || '',
      partnerTel: p.partner?.tel || '',
      partnerEmail: p.partner?.email || '',
      partnerContact: p.partner?.contactPerson || '',
      itemId: code,
      status: p.status || '정상',
      orderCycle: p.orderCycle || (p.partner?.leadTime ? `D+${p.partner.leadTime}` : ''),
      leadDays: (() => {
        const cycle = p.orderCycle || (p.partner?.leadTime ? `D+${p.partner.leadTime}` : '');
        if (cycle) return parseLeadTimeDays(cycle);
        return p.partner?.leadTime || 1;
      })(),
      consumedSinceSnap:
        elapsedProdDays > 0 && effectiveDailyUsage > 0
          ? Math.round(effectiveDailyUsage * elapsedProdDays * 100) / 100
          : 0,
      snapAsOfDate: latestSnapDate,
      discontinuedDate: discDate,
      isReplaced: isReplacedItem,
      replacementNote,
      historicalP80Boxes,
      historicalMaxBoxes,
      historicalRcvCount,
      minOrderQty: Number(p.minOrderQty) || 0,
      excelRowOrder: getExcelSheetOrderIndex(p.id, name),
      isSurveyCanonical:
        latestSurveyIds.size === 0 ||
        latestSurveyIds.has(p.id) ||
        (Boolean(norm) && canonicalSurveyNorms.has(norm)),
    });
  }

  rows.sort(
    (a, b) =>
      (a.excelRowOrder ?? 999999) - (b.excelRowOrder ?? 999999) ||
      String(a.warehouse).localeCompare(String(b.warehouse)) ||
      String(a.itemId).localeCompare(String(b.itemId))
  );
  const suppliers = Array.from(suppliersSet).sort();
  const dormantCount = rows.filter((r) => r.isDormant).length;
  const unlinkedDormantCount = rows.filter((r) => r.dormantTier === 'unlinked_dormant').length;

  return {
    rows,
    suppliers,
    checkDate,
    auditCount: rows.length,
    rowCount: rows.length,
    liveBomDate: liveBomUsage?.asOfDate || '',
    liveBomBasisNote: liveBomUsage?.basisNote || '',
    liveBomWeekdayFactors: liveBomUsage?.weekdayFactors,
    liveBomWeekdayNote: liveBomUsage?.weekdaySampleNote || '',
    liveBomCount: liveBomUsage?.rowCount || 0,
    dormantDays,
    dormantCount,
    unlinkedDormantCount,
    dormantLatestOrderDate: dormantAnalysis?.latestOrderDate || '',
    dormantLatestSnapDate: dormantAnalysis?.latestSnapDate || '',
    latestSnapDate,
    elapsedProdDays,
    orderFile: 'PostgreSQL DB + 완제품 수주 x BOM 실시간 일사용량',
    masterSource: 'db_live_bom',
    auditFile: null,
    errors,
  };
}
