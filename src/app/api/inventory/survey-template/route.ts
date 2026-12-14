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
import {
  SURVEY_WAREHOUSES,
  CANONICAL_SURVEY_SHELF_ORDER,
  type SurveyWarehouse,
} from '@/lib/gfs/surveyShelfOrder';
import {
  buildSurveyXlsxBuffer,
  type SurveySheetItem,
  type SurveyOrderBomLine,
} from '@/lib/gfs/surveyXlsxBuilder';

export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

// GET /api/inventory/survey-template?date=YYYY-MM-DD&warehouse=냉동(선택)
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const rawDate = searchParams.get('date') || kstToday();
    const dateStr = DATE_RE.test(rawDate) ? rawDate : kstToday();
    const rawWh = (searchParams.get('warehouse') || '').trim();
    const singleWarehouse: SurveyWarehouse | null = isSurveyWarehouse(rawWh) ? rawWh : null;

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
          name: true,
          spec: true,
          warehouse: true,
          boxQty: true,
          isUsed: true,
          status: true,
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
        where: { snapshotDate: { lte: dateStr } },
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      }),
    ]);

    const snapDateUsed = latestSnapDateRow?.snapshotDate || null;
    const snapRows = snapDateUsed
      ? await prisma.inventorySnapshot.findMany({
          where: { snapshotDate: snapDateUsed },
          select: {
            productName: true,
            warehouse: true,
            currentQty: true,
            unitPrice: true,
            packUnit: true,
          },
        })
      : [];

    // 3. 자재별 금일 수주 소요량 계산
    const reprMap = new Map<number, number>();
    for (const r of reprRows) {
      reprMap.set(r.orderProductId, r.reprProductId);
    }

    const matRawMap = new Map<
      number,
      Map<string, { parent: string; orderQty: number; rawQty: number; unit: string; bags: number }>
    >();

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

        const dailyGrams = demand.qty * det.unitQty * yieldFactor;
        const bags = calcDailyUsageFromParams(
          dailyGrams,
          divisor,
          cp.bomMultiplier || 1,
          buf,
          cp.bomRoundDigits ?? 1,
        );

        let pMap = matRawMap.get(cp.id);
        if (!pMap) {
          pMap = new Map();
          matRawMap.set(cp.id, pMap);
        }
        const existing = pMap.get(demand.name);
        if (existing) {
          existing.orderQty += demand.qty;
          existing.rawQty += rawQty;
          existing.bags = Math.round((existing.bags + bags) * 10) / 10;
        } else {
          pMap.set(demand.name, {
            parent: demand.name,
            orderQty: demand.qty,
            rawQty,
            unit: det.unit || 'g',
            bags,
          });
        }
      }
    }

    const matOrderMap = new Map<
      number,
      { orderBoms: SurveyOrderBomLine[]; totalOrderBags: number }
    >();
    for (const [matId, pMap] of matRawMap.entries()) {
      const list: SurveyOrderBomLine[] = Array.from(pMap.values())
        .sort((a, b) => b.bags - a.bags || b.rawQty - a.rawQty)
        .map((x) => ({
          parent: x.parent,
          orderQty: Math.round(x.orderQty),
          rawDisplay: formatRawQty(x.rawQty, x.unit),
          bags: Math.round(x.bags * 10) / 10,
        }));
      const totalOrderBags = Math.round(list.reduce((s, x) => s + x.bags, 0) * 10) / 10;
      matOrderMap.set(matId, { orderBoms: list, totalOrderBags });
    }

    // 4. 스냅샷(전일 재고/단가 폴백) 맵 & 품목 정규화 인덱스 구축
    const snapByWhNorm = new Map<string, { qty: number; price: number; pack: number }>();
    const snapByNorm = new Map<string, { qty: number; price: number; pack: number }>();
    for (const s of snapRows) {
      const nk = normName(s.productName);
      if (!nk) continue;
      const entry = {
        qty: Number(s.currentQty) || 0,
        price: Number(s.unitPrice) || 0,
        pack: Number(s.packUnit) || 0,
      };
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
    const enrichedProducts: EnrichedProduct[] = allProducts.map((p) => {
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
      return ep;
    });

    // 5. 창고별 진열 순서(정본) 유지 + 신규 BOM 활성 자재 자동 하단 추가
    const itemsByWarehouse: Record<SurveyWarehouse, SurveySheetItem[]> = {
      부자재: [],
      냉장1: [],
      냉장2: [],
      냉동: [],
      상온: [],
    };
    const usedProductIds = new Set<number>();
    let syntheticId = -1;

    for (const wh of SURVEY_WAREHOUSES) {
      const shelfList = CANONICAL_SURVEY_SHELF_ORDER[wh];
      const out: SurveySheetItem[] = [];

      for (const shelfName of shelfList) {
        const nk = normName(shelfName);
        const candidates = nk ? productsByNorm.get(nk) || [] : [];

        let matched: EnrichedProduct | null = null;
        if (candidates.length > 0) {
          let bestScore = -1;
          for (const c of candidates) {
            let score = 0;
            if (c.warehouse === wh) score += 100;
            if (matOrderMap.has(c.id)) score += 20;
            if (c.isUsed && !isTerminalProductStatus(c.status)) score += 10;
            if (c.resolvedPrice > 0) score += 5;
            if (score > bestScore) {
              bestScore = score;
              matched = c;
            }
          }
        }

        if (matched) usedProductIds.add(matched.id);

        const snap =
          (nk ? snapByWhNorm.get(`${wh}|${nk}`) : undefined) ||
          (nk ? snapByNorm.get(nk) : undefined);

        const bomInfo = matched ? matOrderMap.get(matched.id) : undefined;
        const price =
          (matched?.resolvedPrice || 0) > 0
            ? matched!.resolvedPrice
            : (snap?.price || 0) > 0
              ? snap!.price
              : 0;
        const boxQty =
          (matched?.boxQty || 0) > 0
            ? Number(matched!.boxQty)
            : (snap?.pack || 0) > 0
              ? snap!.pack
              : 1;

        out.push({
          id: matched ? matched.id : syntheticId--,
          supplier: matched?.partner?.name || '',
          name: shelfName,
          warehouse: wh,
          boxQty: boxQty > 0 ? boxQty : 1,
          price: Math.round(price),
          prevBags: snap ? Math.round(snap.qty * 10) / 10 : 0,
          orderBoms: bomInfo?.orderBoms || [],
          totalOrderBags: bomInfo?.totalOrderBags || 0,
        });
      }

      // 신규 BOM 활성 품목 자동 추가 (정본 목록에 없는 품목 중 금일 수주 BOM 소요량 > 0)
      const extras = enrichedProducts
        .filter(
          (p) =>
            p.warehouse === wh &&
            p.isUsed &&
            !usedProductIds.has(p.id) &&
            !isTerminalProductStatus(p.status) &&
            (matOrderMap.get(p.id)?.totalOrderBags || 0) > 0,
        )
        .sort((a, b) => {
          const ba = matOrderMap.get(a.id)?.totalOrderBags || 0;
          const bb = matOrderMap.get(b.id)?.totalOrderBags || 0;
          if (bb !== ba) return bb - ba;
          return a.name.localeCompare(b.name, 'ko');
        });

      for (const p of extras) {
        usedProductIds.add(p.id);
        const snap =
          (p.norm ? snapByWhNorm.get(`${wh}|${p.norm}`) : undefined) ||
          (p.norm ? snapByNorm.get(p.norm) : undefined);
        const bomInfo = matOrderMap.get(p.id);
        out.push({
          id: p.id,
          supplier: p.partner?.name || '',
          name: p.name,
          warehouse: wh,
          boxQty: Number(p.boxQty) > 0 ? Number(p.boxQty) : (snap?.pack || 1),
          price: Math.round(p.resolvedPrice > 0 ? p.resolvedPrice : snap?.price || 0),
          prevBags: snap ? Math.round(snap.qty * 10) / 10 : 0,
          orderBoms: bomInfo?.orderBoms || [],
          totalOrderBags: bomInfo?.totalOrderBags || 0,
          isNewItem: true,
        });
      }

      itemsByWarehouse[wh] = out;
    }

    // 6. XLSX 버퍼 생성
    const xlsxBuf = buildSurveyXlsxBuffer({
      dateStr,
      orderDateUsed,
      orderTotalQty,
      itemsByWarehouse,
      singleWarehouse,
    });

    const filename = singleWarehouse
      ? `일일_재고조사표_${singleWarehouse}_${dateStr}.xlsx`
      : `일일_재고조사표_${dateStr}.xlsx`;
    const encodedFilename = encodeURIComponent(filename);

    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="daily_inventory_survey_${dateStr}.xlsx"; filename*=UTF-8''${encodedFilename}`,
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
