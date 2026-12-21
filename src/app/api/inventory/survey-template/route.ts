import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { normName } from '@/lib/gfs/norm';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import {
  dedupSalesOrders,
  matchBomHeader,
  isDummyBomDetail,
  calcDailyUsageFromParams,
  pickLatestValidPrice,
} from '@/lib/gfs/bomMatch';
import { BARCODE_SPLIT_MAP } from '@/lib/gfs/liveUsage';
import {
  SURVEY_WAREHOUSES,
  CANONICAL_SURVEY_ITEMS,
  type SurveyWarehouse,
} from '@/lib/gfs/surveyShelfOrder';
import {
  buildSurveyXlsxBuffer,
  type SurveySheetItem,
  type SurveyOrderBomLine,
} from '@/lib/gfs/surveyXlsxBuilder';

export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function stripVendorPrefix(name: string): string {
  return String(name || '').replace(/^(\[[^\]]+\]\s*)?[가-힣A-Za-z0-9&]+\)\s*/g, (m, wh) => wh || '');
}

function roundOrderBags(val: number): number {
  if (!(val > 0)) return 0;
  if (val < 0.1) return Math.max(0.01, Math.round(val * 100) / 100);
  return Math.round(val * 10) / 10;
}

function isSurveyWarehouse(v: string | null | undefined): v is SurveyWarehouse {
  return !!v && (SURVEY_WAREHOUSES as readonly string[]).includes(v);
}

function cleanMenuDisplay(name: string): string {
  return String(name || '')
    .replace(/^\(주문\)\s*/g, '')
    .replace(/\s*[12]편$/g, '')
    .replace(/[12]$/g, '')
    .trim();
}

function parseBagWeightGrams(name: string, spec: string): number {
  const src = `${name || ''} ${spec || ''}`;
  const mKg = src.match(/(\d+(?:\.\d+)?)\s*(?:kg|l)\b/i);
  if (mKg) {
    const v = Number(mKg[1]);
    if (v > 0 && v <= 50) return v * 1000;
  }
  const mG = src.match(/(\d+(?:\.\d+)?)\s*(?:g|ml)\b/i);
  if (mG) {
    const v = Number(mG[1]);
    if (v > 0) return v;
  }
  return 0;
}

function formatRawQty(raw: number, unit: string): string {
  const u = (unit || 'g').trim();
  const ul = u.toLowerCase();
  if (ul === 'g') {
    if (raw >= 1000) {
      const kg = raw / 1000;
      return `${kg >= 100 ? Math.round(kg).toLocaleString() : kg.toFixed(1)}kg`;
    }
    return `${Math.round(raw).toLocaleString()}g`;
  }
  if (ul === 'kg') {
    return `${raw >= 100 ? Math.round(raw).toLocaleString() : raw.toFixed(1)}kg`;
  }
  if (ul === 'ml') {
    if (raw >= 1000) return `${(raw / 1000).toFixed(1)}L`;
    return `${Math.round(raw).toLocaleString()}ml`;
  }
  if (ul === 'l') {
    return `${raw.toFixed(1)}L`;
  }
  const rounded = raw >= 10 ? Math.round(raw) : Math.round(raw * 10) / 10;
  return `${rounded.toLocaleString()}${u}`;
}

// GET /api/inventory/survey-template?date=YYYY-MM-DD&warehouse=냉동(선택)&mode=blank|filled
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const rawDate = searchParams.get('date') || kstToday();
    const dateStr = DATE_RE.test(rawDate) ? rawDate : kstToday();
    const rawWh = (searchParams.get('warehouse') || '').trim();
    const singleWarehouse: SurveyWarehouse | null = isSurveyWarehouse(rawWh) ? rawWh : null;
    const mode: 'blank' | 'filled' = searchParams.get('mode') === 'filled' ? 'filled' : 'blank';
    const format: 'xlsx' | 'json' = searchParams.get('format') === 'json' ? 'json' : 'xlsx';

    // 1. 기준일 수주 조회 (해당일 수주가 없으면 직전 최신 수주일 자동 폴백)
    let orderDateUsed = dateStr;
    let rawOrders = await prisma.salesOrder.findMany({
      where: { orderDate: dateStr },
      select: {
        id: true,
        orderDate: true,
        remark: true,
        totalQty: true,
        totalAmount: true,
        details: {
          where: { totalQty: { gt: 0 } },
          select: {
            productId: true,
            totalQty: true,
            product: { select: { name: true } },
          },
        },
      },
    });

    if (rawOrders.length === 0) {
      const latestOrder = await prisma.salesOrder.findFirst({
        where: { orderDate: { lte: dateStr } },
        orderBy: { orderDate: 'desc' },
        select: { orderDate: true },
      });
      if (latestOrder?.orderDate) {
        orderDateUsed = latestOrder.orderDate;
        rawOrders = await prisma.salesOrder.findMany({
          where: { orderDate: orderDateUsed },
          select: {
            id: true,
            orderDate: true,
            remark: true,
            totalQty: true,
            totalAmount: true,
            details: {
              where: { totalQty: { gt: 0 } },
              select: {
                productId: true,
                totalQty: true,
                product: { select: { name: true } },
              },
            },
          },
        });
      }
    }

    const dedupedOrders = dedupSalesOrders(rawOrders);

    // 1편/2편 및 (주문) 접두어 통합 집계
    const menuDemand = new Map<string, { productId: number; name: string; qty: number }>();
    let orderTotalQty = 0;
    for (const o of dedupedOrders) {
      for (const d of o.details) {
        const qty = Number(d.totalQty) || 0;
        if (qty <= 0) continue;
        orderTotalQty += qty;
        const disp = cleanMenuDisplay(d.product?.name || '');
        if (!disp) continue;
        const key = disp.replace(/\s+/g, '');
        const cur = menuDemand.get(key);
        if (cur) {
          cur.qty += qty;
        } else {
          menuDemand.set(key, { productId: d.productId, name: disp, qty });
        }
      }
    }

    // 2. 대표품목 + BOM + 품목 마스터 + 최신 스냅샷 병렬 조회
    const [reprRows, bomHeaders, allProducts, latestSnapDateRow] = await Promise.all([
      prisma.reprProduct.findMany({
        select: { orderProductId: true, reprProductId: true },
      }),
      prisma.bomHeader.findMany({
        where: { isUsed: true },
        select: {
          id: true,
          parentProductId: true,
          parentProduct: { select: { id: true, name: true } },
          details: {
            where: { unitQty: { gt: 0 } },
            select: {
              childProductId: true,
              unitQty: true,
              unit: true,
              yieldRate: true,
              orderBuffer: true,
              childProduct: {
                select: {
                  id: true,
                  name: true,
                  spec: true,
                  bomDivisor: true,
                  bomMultiplier: true,
                  bomRoundDigits: true,
                },
              },
            },
          },
        },
      }),
      prisma.product.findMany({
        select: {
          id: true,
          productCode: true,
          name: true,
          category: true,
          spec: true,
          unit: true,
          warehouse: true,
          boxQty: true,
          bomDivisor: true,
          bomMultiplier: true,
          bomRoundDigits: true,
          isUsed: true,
          status: true,
          remark: true,
          partner: { select: { name: true } },
          prices: {
            select: {
              id: true,
              effectiveDate: true,
              purchasePrice: true,
              deliveryPrice: true,
            },
          },
        },
      }),
      prisma.inventorySnapshot.findFirst({
        where: { snapshotDate: { lt: dateStr } },
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      }),
    ]);

    const fallbackSnapDateRow = latestSnapDateRow
      ? null
      : await prisma.inventorySnapshot.findFirst({
          where: { snapshotDate: { lte: dateStr } },
          orderBy: { snapshotDate: 'desc' },
          select: { snapshotDate: true },
        });
    const snapDateUsed = latestSnapDateRow?.snapshotDate || fallbackSnapDateRow?.snapshotDate || null;
    const [snapRows, todaySnapRows, liveInvRows] = await Promise.all([
      snapDateUsed
        ? prisma.inventorySnapshot.findMany({
            where: { snapshotDate: snapDateUsed },
            select: {
              productId: true,
              productName: true,
              warehouse: true,
              currentQty: true,
              unitPrice: true,
              packUnit: true,
              expiryDate: true,
            },
          })
        : Promise.resolve([]),
      format === 'json'
        ? prisma.inventorySnapshot.findMany({
            where: { snapshotDate: dateStr },
            select: {
              productId: true,
              productName: true,
              warehouse: true,
              currentQty: true,
              boxQty: true,
              pieceQty: true,
              expiryDate: true,
              remark: true,
            },
          })
        : Promise.resolve([]),
      mode === 'filled' || format === 'json'
        ? prisma.inventory.findMany({
            select: {
              productId: true,
              warehouse: true,
              currentQty: true,
              expiryDate: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const todaySnapByProdWh = new Map<string, (typeof todaySnapRows)[number]>();
    const todaySnapByProd = new Map<number, (typeof todaySnapRows)[number]>();
    for (const s of todaySnapRows) {
      if (s.productId == null) continue;
      if (s.warehouse) todaySnapByProdWh.set(`${s.productId}|${s.warehouse}`, s);
      if (!todaySnapByProd.has(s.productId)) todaySnapByProd.set(s.productId, s);
    }

    const liveInvByProdWh = new Map<string, { qty: number; expiryDate: string }>();
    const liveInvByProd = new Map<number, { qty: number; expiryDate: string }>();
    for (const inv of liveInvRows) {
      if (inv.productId == null) continue;
      const qty = Number(inv.currentQty) || 0;
      const exp = String(inv.expiryDate || '').trim();
      if (inv.warehouse) {
        const k = `${inv.productId}|${inv.warehouse}`;
        const prev = liveInvByProdWh.get(k);
        if (prev) {
          prev.qty += qty;
          if (!prev.expiryDate && exp) prev.expiryDate = exp;
        } else {
          liveInvByProdWh.set(k, { qty, expiryDate: exp });
        }
      }
      const prevAny = liveInvByProd.get(inv.productId);
      if (prevAny) {
        prevAny.qty += qty;
        if (!prevAny.expiryDate && exp) prevAny.expiryDate = exp;
      } else {
        liveInvByProd.set(inv.productId, { qty, expiryDate: exp });
      }
    }

    // 3. 자재별 금일 수주 소요량 계산 (통합 바코드 분할 + 삭제/구코드 중복 ID 병합)
    const productById = new Map(allProducts.map((p) => [p.id, p]));
    const productByCodeExact = new Map<string, (typeof allProducts)[number]>();
    for (const p of allProducts) {
      const code = p.productCode?.trim();
      if (!code) continue;
      const prev = productByCodeExact.get(code);
      if (!prev || (!prev.isUsed && p.isUsed)) productByCodeExact.set(code, p);
    }

    const reprMap = new Map<number, number>();
    for (const r of reprRows) {
      reprMap.set(r.orderProductId, r.reprProductId);
    }

    const matRawMap = new Map<
      number,
      Map<string, { parent: string; orderQty: number; rawQty: number; unit: string; bagsFloat: number }>
    >();

    // 동일 자재의 구/삭제 중복 ID 및 대체 완료 ID가 BOM에 남아있는 경우 활성 정본 행으로 병합
    const BOM_TO_ACTIVE_ALIAS: Record<number, number> = {
      1307: 225,  // [상온] 핫도그번(삭제) -> [냉동] 핫도그번(정상)
      298: 269,   // [상온] 구운롤김(삭제) -> [상온] 점보롤김(정상)
      1404: 193,  // [냉동]갈비함박40 PK(삭제) -> 30003051(정상)
      582: 584,   // [냉동]실속소시전(삭제) -> GFS-20261102-010(정상)
      428: 390,   // NEW혜자)반반제육(삭제) -> PM-00020(정상)
      1408: 1384, // 두레)DRG-2-1호(삭제) -> 30003751(사용)
      63: 1386,   // [냉장] 마카로니샐러드(단종) -> 30003566-6505(정상)
      1121: 1441, // I2R)2.8파이김밥뚜껑 -> 아이투알)2.8파이 꼬마김밥 뚜껑
      1119: 1442, // I2R)2.8파이김밥용기 -> 아이투알)2.8파이 꼬마김밥 용기
    };

    const addMatUsage = (
      targetId: number,
      parent: string,
      orderQty: number,
      rawQty: number,
      unit: string,
      bagsFloat: number,
    ) => {
      if (!(bagsFloat > 0) && !(rawQty > 0)) return;
      const resolvedId = BOM_TO_ACTIVE_ALIAS[targetId] || targetId;
      let pMap = matRawMap.get(resolvedId);
      if (!pMap) {
        pMap = new Map();
        matRawMap.set(resolvedId, pMap);
      }
      const existing = pMap.get(parent);
      if (existing) {
        existing.orderQty += orderQty;
        existing.rawQty += rawQty;
        existing.bagsFloat += bagsFloat;
      } else {
        pMap.set(parent, { parent, orderQty, rawQty, unit, bagsFloat });
      }
    };

    for (const demand of menuDemand.values()) {
      const effPid = reprMap.get(demand.productId) || demand.productId;
      const header = matchBomHeader(demand.name, effPid, bomHeaders);
      if (!header) continue;

      for (const det of header.details) {
        if (isDummyBomDetail(det.unit, det.unitQty)) continue;
        const cp = det.childProduct;
        if (!cp) continue;

        const yieldFactor = det.yieldRate > 0 ? 100 / det.yieldRate : 1;
        const buf = det.orderBuffer > 0 ? det.orderBuffer : 1;
        const rawQty = demand.qty * det.unitQty * yieldFactor * buf;

        // 3-1) 통합 바코드 (30003107/30003108/30003109) -> 적색/청색 롤 + 에코피드수축필름 분할
        const rawCode = productById.get(cp.id)?.productCode?.trim() || '';
        const splitRules = rawCode ? BARCODE_SPLIT_MAP[rawCode] : undefined;
        if (splitRules) {
          for (const rule of splitRules) {
            const target = productByCodeExact.get(rule.targetCode);
            if (!target) continue;
            const splitSheets = rawQty * rule.ratio;
            const splitRollFloat = rule.divisor > 0 ? splitSheets / rule.divisor : 0;
            addMatUsage(target.id, demand.name, demand.qty, splitSheets, '매', splitRollFloat);
          }
          continue;
        }

        let divisor = cp.bomDivisor > 0 ? cp.bomDivisor : 0;
        const uLower = (det.unit || '').trim().toLowerCase();
        if (divisor <= 0) {
          if (uLower === 'g' || uLower === 'ml' || uLower === '') {
            divisor = parseBagWeightGrams(cp.name, cp.spec || '') || 1000;
          } else if (uLower === 'kg' || uLower === 'l') {
            const bw = parseBagWeightGrams(cp.name, cp.spec || '');
            divisor = bw ? bw / 1000 : 1;
          } else {
            const mEa = cp.name.match(/(\d[\d,]*)\s*(?:ea|매|개|장)/i);
            divisor = mEa ? Number(mEa[1].replace(/,/g, '')) || 1 : 1;
          }
        }

        const mul = cp.bomMultiplier > 0 ? cp.bomMultiplier : 1;
        const bagsFloat = divisor > 0 ? (rawQty / divisor) * mul : 0;
        // 아주 작은 수량이라도 BOM 정본 함수로 검증된 양수 유지
        const safeBagsFloat =
          bagsFloat > 0
            ? bagsFloat
            : calcDailyUsageFromParams(
                demand.qty * det.unitQty * yieldFactor,
                divisor,
                mul,
                buf,
                cp.bomRoundDigits ?? 1,
              );

        addMatUsage(cp.id, demand.name, demand.qty, rawQty, det.unit || 'g', safeBagsFloat);
      }
    }

    const matOrderMap = new Map<
      number,
      { orderBoms: SurveyOrderBomLine[]; totalOrderBags: number }
    >();
    for (const [matId, pMap] of matRawMap.entries()) {
      const sorted = Array.from(pMap.values()).sort(
        (a, b) => b.bagsFloat - a.bagsFloat || b.rawQty - a.rawQty,
      );
      const list: SurveyOrderBomLine[] = sorted.map((x) => ({
        parent: x.parent,
        orderQty: Math.round(x.orderQty),
        rawDisplay: formatRawQty(x.rawQty, x.unit),
        bags: roundOrderBags(x.bagsFloat),
      }));
      const rawSum = sorted.reduce((s, x) => s + x.bagsFloat, 0);
      const totalOrderBags = roundOrderBags(rawSum);
      matOrderMap.set(matId, { orderBoms: list, totalOrderBags });
    }

    // 4. 스냅샷(전일 재고/단가 폴백) 맵 & 품목 정규화 인덱스 구축
    const snapByProdWh = new Map<string, { qty: number; price: number; pack: number; expiryDate: string }>();
    const snapByProd = new Map<number, { qty: number; price: number; pack: number; expiryDate: string }>();
    const snapByWhNorm = new Map<string, { qty: number; price: number; pack: number; expiryDate: string }>();
    const snapByNorm = new Map<string, { qty: number; price: number; pack: number; expiryDate: string }>();
    for (const s of snapRows) {
      const entry = {
        qty: Number(s.currentQty) || 0,
        price: Number(s.unitPrice) || 0,
        pack: Number(s.packUnit) || 0,
        expiryDate: String((s as any).expiryDate || '').trim(),
      };
      if (s.productId != null) {
        if (s.warehouse) {
          const pwKey = `${s.productId}|${s.warehouse}`;
          const prev = snapByProdWh.get(pwKey);
          if (!prev || entry.qty > prev.qty) snapByProdWh.set(pwKey, entry);
        }
        const prevP = snapByProd.get(s.productId);
        if (!prevP || entry.qty > prevP.qty) snapByProd.set(s.productId, entry);
      }
      const nk = normName(s.productName);
      if (!nk) continue;
      if (s.warehouse) {
        const whKey = `${s.warehouse}|${nk}`;
        const prev = snapByWhNorm.get(whKey);
        if (!prev || entry.qty > prev.qty) snapByWhNorm.set(whKey, entry);
      }
      const prevAny = snapByNorm.get(nk);
      if (!prevAny || entry.qty > prevAny.qty) snapByNorm.set(nk, entry);
    }

    type EnrichedProduct = (typeof allProducts)[number] & {
      resolvedPrice: number;
      norm: string;
    };
    const productsByNorm = new Map<string, EnrichedProduct[]>();
    const productsByStripped = new Map<string, EnrichedProduct[]>();
    const productsByCode = new Map<string, EnrichedProduct[]>();
    for (const p of allProducts) {
      const latestP = pickLatestValidPrice(p.prices);
      const resolvedPrice = Math.max(
        Number(latestP?.purchasePrice ?? 0),
        Number(latestP?.deliveryPrice ?? 0),
      );
      const norm = normName(p.name);
      const ep: EnrichedProduct = { ...p, resolvedPrice, norm };
      if (norm) {
        const arr = productsByNorm.get(norm);
        if (arr) arr.push(ep);
        else productsByNorm.set(norm, [ep]);
      }
      const strippedNorm = normName(stripVendorPrefix(p.name));
      if (strippedNorm && strippedNorm !== norm) {
        const arr = productsByStripped.get(strippedNorm);
        if (arr) arr.push(ep);
        else productsByStripped.set(strippedNorm, [ep]);
      }
      if (p.productCode) {
        const codeKey = p.productCode.trim();
        if (codeKey) {
          const arr = productsByCode.get(codeKey);
          if (arr) arr.push(ep);
          else productsByCode.set(codeKey, [ep]);
        }
      }
    }

    // 5. 창고별 정본(302개 정리본) 순서 및 내용 그대로 구성 + 금일 수주 BOM 소요량 자동 매칭
    const itemsByWarehouse: Record<SurveyWarehouse, SurveySheetItem[]> = {
      부자재: [],
      냉장1: [],
      냉장2: [],
      냉동: [],
      상온: [],
    };
    let syntheticId = -1;

    for (const wh of SURVEY_WAREHOUSES) {
      const canonicalList = CANONICAL_SURVEY_ITEMS[wh];
      const out: SurveySheetItem[] = [];

      for (const row of canonicalList) {
        const nk = normName(row.name);
        const snk = normName(stripVendorPrefix(row.name));
        const rowCode = row.code?.trim() || '';
        const exactMatches = nk ? productsByNorm.get(nk) || [] : [];
        const primaryCandidates =
          exactMatches.length > 0
            ? exactMatches
            : rowCode
              ? productsByCode.get(rowCode) || []
              : [];
        const candidates =
          primaryCandidates.length > 0
            ? primaryCandidates
            : [
                ...(snk ? productsByNorm.get(snk) || [] : []),
                ...(snk ? productsByStripped.get(snk) || [] : []),
              ];

        let matched: EnrichedProduct | null = null;
        if (candidates.length > 0) {
          let bestScore = -1;
          for (const c of candidates) {
            let score = 0;
            const isActiveProd = c.isUsed && !isTerminalProductStatus(c.status);
            const isMaterialCat = c.category !== '완성품' && c.category !== '반제품';
            if (isMaterialCat) score += 150;
            if (c.norm === nk) score += 200;
            if (c.warehouse === wh) score += 100;
            if (matOrderMap.has(c.id)) score += 60;
            if (isActiveProd) score += 40;
            if (isActiveProd && rowCode && c.productCode?.trim() === rowCode) score += 30;
            if (c.resolvedPrice > 0) score += 5;
            if (score > bestScore) {
              bestScore = score;
              matched = c;
            }
          }
        }

        // 발주제외·삭제·단종·불용·이관·미사용 품목은 재고조사표(화면·엑셀 양식)에서 제외
        // (동일 품명의 정상 활성 중복 품목이 있는 경우에만 유지)
        if (
          matched &&
          (!matched.isUsed || isTerminalProductStatus(matched.status)) &&
          !candidates.some((c) => c.isUsed && !isTerminalProductStatus(c.status))
        ) {
          continue;
        }

        const snap =
          (matched ? snapByProdWh.get(`${matched.id}|${wh}`) : undefined) ||
          (matched ? snapByProd.get(matched.id) : undefined) ||
          (nk ? snapByWhNorm.get(`${wh}|${nk}`) : undefined) ||
          (nk ? snapByNorm.get(nk) : undefined);

        const bomInfo = matched ? matOrderMap.get(matched.id) : undefined;
        const price =
          (row.price || 0) > 0
            ? row.price!
            : (matched?.resolvedPrice || 0) > 0
              ? matched!.resolvedPrice
              : (snap?.price || 0) > 0
                ? snap!.price
                : 0;
        const boxQty =
          row.boxQty > 0
            ? row.boxQty
            : (matched?.boxQty || 0) > 0
              ? Number(matched!.boxQty)
              : (snap?.pack || 0) > 0
                ? snap!.pack
                : 1;

        const liveInv =
          mode === 'filled' && matched
            ? liveInvByProdWh.get(`${matched.id}|${wh}`) || liveInvByProd.get(matched.id)
            : undefined;
        const prevBagsVal = snap ? Math.round(snap.qty * 10) / 10 : 0;
        const currentBagsVal =
          mode === 'filled'
            ? liveInv
              ? Math.round(liveInv.qty * 10) / 10
              : prevBagsVal
            : undefined;
        const expiryVal =
          mode === 'filled' ? liveInv?.expiryDate || snap?.expiryDate || '' : undefined;

        out.push({
          id: matched ? matched.id : syntheticId--,
          supplier: row.supplier || matched?.partner?.name || '',
          name: row.name,
          warehouse: wh,
          boxQty: boxQty > 0 ? boxQty : 1,
          price: Math.round(price),
          prevBags: prevBagsVal,
          orderBoms: bomInfo?.orderBoms || [],
          totalOrderBags: bomInfo?.totalOrderBags || 0,
          currentBags: currentBagsVal,
          expiryDate: expiryVal,
        });
      }

      itemsByWarehouse[wh] = out;
    }

    // 6. JSON 응답 (화면 직접 입력용 신양식 재고조사표)
    if (format === 'json') {
      const jsonByWarehouse: Record<SurveyWarehouse, any[]> = {
        부자재: [],
        냉장1: [],
        냉장2: [],
        냉동: [],
        상온: [],
      };
      for (const wh of SURVEY_WAREHOUSES) {
        const list = itemsByWarehouse[wh] || [];
        jsonByWarehouse[wh] = list.map((it, idx) => {
          const matchedProd = it.id > 0 ? productById.get(it.id) : undefined;
          const liveInv =
            it.id > 0
              ? liveInvByProdWh.get(`${it.id}|${wh}`) || liveInvByProd.get(it.id)
              : undefined;
          const todaySnap =
            it.id > 0
              ? todaySnapByProdWh.get(`${it.id}|${wh}`) || todaySnapByProd.get(it.id)
              : undefined;
          return {
            rowNo: idx + 1,
            productId: it.id > 0 ? it.id : null,
            productCode: matchedProd?.productCode || '',
            unit: matchedProd?.unit || '봉',
            warehouse: wh,
            supplier: it.supplier,
            name: it.name,
            boxQty: it.boxQty,
            price: it.price,
            prevBags: it.prevBags,
            liveBags: liveInv ? Math.round(liveInv.qty * 100) / 100 : null,
            savedToday: Boolean(todaySnap),
            savedBags: todaySnap ? Math.round(Number(todaySnap.currentQty || 0) * 100) / 100 : null,
            savedBoxes: todaySnap ? Number(todaySnap.boxQty || 0) : null,
            savedPieces: todaySnap ? Number(todaySnap.pieceQty || 0) : null,
            expiryDate: todaySnap?.expiryDate || liveInv?.expiryDate || '',
            remark: todaySnap?.remark || '',
            replacementNote:
              matchedProd?.remark && matchedProd.remark.includes('대체')
                ? matchedProd.remark
                : it.name.includes('구운롤김') && it.name.includes('600매')
                  ? '만전 점보롤김(450매*8롤) 대체 완료 (구운롤김 발주 중단)'
                  : '',
            orderBoms: it.orderBoms || [],
            totalOrderBags: it.totalOrderBags || 0,
            isMatched: it.id > 0,
          };
        });
      }
      return NextResponse.json(
        {
          success: true,
          data: {
            dateStr,
            prevSnapDate: snapDateUsed,
            hasTodaySnapshot: todaySnapRows.length > 0,
            todaySnapshotCount: todaySnapRows.length,
            orderDateUsed,
            orderTotalQty,
            itemsByWarehouse: jsonByWarehouse,
          },
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // 6. XLSX 버퍼 생성
    const xlsxBuf = buildSurveyXlsxBuffer({
      dateStr,
      orderDateUsed,
      orderTotalQty,
      itemsByWarehouse,
      singleWarehouse,
      mode,
    });

    const prefix = mode === 'filled' ? '현재고_보고서' : '일일_재고조사표';
    const filename = singleWarehouse
      ? `${prefix}_${singleWarehouse}_${dateStr}.xlsx`
      : `${prefix}_${dateStr}.xlsx`;
    const encodedFilename = encodeURIComponent(filename);

    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${mode === 'filled' ? 'stock_report' : 'daily_inventory_survey'}_${dateStr}.xlsx"; filename*=UTF-8''${encodedFilename}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[GET /api/inventory/survey-template] error:', err);
    return NextResponse.json(
      { success: false, error: '재고조사표 엑셀 생성 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
