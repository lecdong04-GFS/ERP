import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday, makeDocNo } from '@/lib/kst';
import { touchDashboardSnapshot } from '@/lib/dashboard/touch';
import { calcExpectedDeliveryInfo, normalizeDateYmd } from '@/lib/gfs/orderCalc';

const SKIP_STOCK_TAG = '[재고가산제외]';

function hasSkipStockMarker(...remarks: (string | null | undefined)[]): boolean {
  return remarks.some((r) => typeof r === 'string' && r.includes(SKIP_STOCK_TAG));
}
import {
  calcBagPriceFromBox,
  calcBoxPrice,
  isBagUnitLabel,
  isBoxUnitLabel,
  normalizePackUnit,
  pickLatestValidPurchasePrice,
  resolveBagPrice,
  unitPriceForOrderUnit,
} from '@/lib/gfs/pricing';

// GET /api/purchase/receiving
// - ?type=pending_orders : 아직 입고되지 않은 발주서(PurchaseOrderDetail) 목록 반환 (입고등록 대기 목록)
// - ?startDate=...&endDate=...&status=... : 실제 입고 이력(Receiving) 목록 반환
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type');
    const rawReceivingDate = searchParams.get('receivingDate');
    const rawStartDate = searchParams.get('startDate');
    const rawEndDate = searchParams.get('endDate');
    const receivingDate = rawReceivingDate ? normalizeDateYmd(rawReceivingDate) : null;
    const startDate = rawStartDate ? normalizeDateYmd(rawStartDate) : null;
    const endDate = rawEndDate ? normalizeDateYmd(rawEndDate) : null;
    const status = searchParams.get('status');
    const search = searchParams.get('search');

    // 1) 입고 대기 발주 목록 (type=pending_orders)
    if (type === 'pending_orders') {
      const poWhere: any = {
        remainQty: { gt: 0 },
        purchaseOrder: {
          status: { in: ['발주', '미입고', '부분입고'] },
        },
      };

      if (startDate || endDate) {
        poWhere.purchaseOrder.orderDate = {};
        if (startDate) poWhere.purchaseOrder.orderDate.gte = startDate;
        if (endDate) poWhere.purchaseOrder.orderDate.lte = endDate;
      }

      if (search) {
        poWhere.OR = [
          { purchaseOrder: { orderNo: { contains: search } } },
          { productName: { contains: search } },
          { productCode: { contains: search } },
          { purchaseOrder: { partnerName: { contains: search } } },
        ];
      }

      const pendingDetails = await prisma.purchaseOrderDetail.findMany({
        where: poWhere,
        include: {
          purchaseOrder: {
            select: {
              id: true,
              orderNo: true,
              orderDate: true,
              deliveryDate: true,
              partnerId: true,
              partnerName: true,
              orderType: true,
              status: true,
              totalAmount: true,
              remark: true,
              partner: { select: { id: true, name: true, leadTime: true, orderDay: true, orderMethod: true, remark: true } },
            },
          },
          product: {
            select: {
              id: true,
              productCode: true,
              name: true,
              spec: true,
              unit: true,
              boxQty: true,
              warehouse: true,
              orderCycle: true,
              prices: {
                orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
                take: 5,
                select: { effectiveDate: true, purchasePrice: true },
              },
            },
          },
        },
        orderBy: { purchaseOrder: { orderDate: 'desc' } },
      });

      const enrichedPending = pendingDetails.map((dt) => {
        const packUnit = normalizePackUnit(dt.product?.boxQty || dt.orderUnitQty);
        const masterBag = pickLatestValidPurchasePrice(dt.product?.prices);
        const rawUnitPrice = Number(dt.unitPrice) || 0;
        const derivedBag =
          rawUnitPrice > 0
            ? isBoxUnitLabel(dt.unit) && packUnit > 1
              ? calcBagPriceFromBox(rawUnitPrice, packUnit)
              : rawUnitPrice
            : masterBag;
        const bagPrice = masterBag > 0 ? masterBag : derivedBag;
        const boxPrice = calcBoxPrice(bagPrice, packUnit);
        const effectiveUnitPrice =
          rawUnitPrice > 0
            ? rawUnitPrice
            : unitPriceForOrderUnit(bagPrice, dt.unit, packUnit);
        const orderDate = normalizeDateYmd(dt.purchaseOrder?.orderDate);
        const deliveryInfo = calcExpectedDeliveryInfo({
          orderDate,
          orderCycle: dt.product?.orderCycle,
          explicitDeliveryDate: dt.purchaseOrder?.deliveryDate,
          partnerLeadTime: dt.purchaseOrder?.partner?.leadTime,
        });
        return {
          ...dt,
          unitPrice: effectiveUnitPrice,
          packUnit,
          bagPrice,
          boxPrice,
          orderDate,
          orderCycle: deliveryInfo.orderCycle,
          leadDays: deliveryInfo.leadDays,
          expectedDeliveryDate: deliveryInfo.expectedDate,
        };
      });

      return NextResponse.json({ success: true, data: enrichedPending });
    }

    // 2) 실제 입고 전표 이력 목록 (Receiving)
    const where: any = {};
    if (receivingDate) {
      where.receivingDate = receivingDate;
    } else if (startDate || endDate) {
      where.receivingDate = {};
      if (startDate) where.receivingDate.gte = startDate;
      if (endDate) where.receivingDate.lte = endDate;
    }

    const partnerId = searchParams.get('partnerId');
    if (partnerId && partnerId !== 'ALL') {
      where.OR = [
        { partnerId },
        { partnerName: { contains: partnerId } },
      ];
    }

    if (status && status !== '전체') {
      if (status === '입고완료') {
        where.status = { in: ['입고완료', '입고', '검수완료'] };
      } else if (status === '취소') {
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [
              { status: '취소' },
              { details: { some: { receivedQty: { lte: 0 } } } },
            ],
          },
        ];
      } else {
        where.status = status;
      }
    }
    if (search) {
      where.OR = [
        { receivingNo: { contains: search } },
        { partnerName: { contains: search } },
        { details: { some: { productName: { contains: search } } } },
        { details: { some: { productCode: { contains: search } } } },
        { details: { some: { lotNo: { contains: search } } } },
      ];
    }

    const receivings = await prisma.receiving.findMany({
      where,
      include: {
        partner: true,
        details: {
          include: {
            product: {
              include: {
                prices: { orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }], take: 10 },
              },
            },
          },
        },
      },
      orderBy: [
        { receivingDate: 'desc' },
        { createdAt: 'desc' },
      ],
    });

    const enrichedReceivings = receivings.map((r) => ({
      ...r,
      details: (r.details || []).map((dt) => {
        const packUnit = normalizePackUnit(dt.product?.boxQty || dt.boxQty);
        const masterBag = pickLatestValidPurchasePrice(dt.product?.prices);
        const rawUnitPrice = Number(dt.unitPrice) || 0;
        const isBox =
          isBoxUnitLabel(dt.unit) || (!isBagUnitLabel(dt.unit) && packUnit > 1);
        const lineBag =
          rawUnitPrice > 0
            ? isBox && packUnit > 1
              ? calcBagPriceFromBox(rawUnitPrice, packUnit)
              : rawUnitPrice
            : 0;
        const bagPrice = resolveBagPrice({
          masterBagPrice: lineBag > 0 ? lineBag : masterBag,
          invUnitPrice: masterBag,
        });
        const boxPrice = calcBoxPrice(bagPrice, packUnit);
        return {
          ...dt,
          packUnit,
          bagPrice,
          boxPrice,
        };
      }),
    }));

    return NextResponse.json({ success: true, data: enrichedReceivings });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch receivings' },
      { status: 500 }
    );
  }
}

// POST /api/purchase/receiving
// 신규 입고 등록 및:
// 1. Receiving & ReceivingDetail 생성
// 2. Inventory (현재고) 원자적 가산/갱신
// 3. MaterialLedger (자재수불부) 입고 거래 자동 기록
// 4. PurchaseOrderDetail & PurchaseOrder (발주서 잔량 차감 및 입고상태 갱신)
export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const { receivingDate: rawReceivingDate, partnerId, partnerName, items = [] } = body;
    const skipInventoryUpdate = Boolean(body.skipInventoryUpdate);
    const createdBy = body.createdBy || auth.user.name || auth.user.loginId;
    const receivingDate = normalizeDateYmd(rawReceivingDate);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivingDate) || items.length === 0) {
      return NextResponse.json(
        { success: false, error: '유효한 입고일자(YYYY-MM-DD)와 입고품목(items)이 필수입니다.' },
        { status: 400 }
      );
    }

    const baseReceivingNo = makeDocNo('RC', receivingDate);

    // Prisma $transaction으로 ACID 원자성 보장 (원격 DB 다건 처리 타임아웃 방지)
    const result = await prisma.$transaction(
      async (tx) => {
        // 0) 기본 협력사(Partner) 외래키 안전성 확보
        let fallbackPartnerId = partnerId;
        if (fallbackPartnerId) {
          const pExists = await tx.partner.findUnique({ where: { id: fallbackPartnerId } });
          if (!pExists) fallbackPartnerId = null;
        }
        if (!fallbackPartnerId) {
          const firstPartner = await tx.partner.findFirst();
          if (firstPartner) {
            fallbackPartnerId = firstPartner.id;
          } else {
            const createdP = await tx.partner.create({
              data: {
                id: 'V001',
                name: partnerName || '기본공급사',
                partnerType: 'P',
              },
            });
            fallbackPartnerId = createdP.id;
          }
        }

        const allPartners = await tx.partner.findMany();
        const partnerById = new Map(allPartners.map((p) => [p.id, p]));
        const partnerByName = new Map(allPartners.map((p) => [p.name.trim(), p]));

        // 0-1) 발주 상세(PurchaseOrderDetail) 일괄 사전 조회 (루프 내 N+1 SELECT 제거)
        const requestedDetailIds: number[] = Array.from(
          new Set<number>(
            items
              .map((it: any) => Number(it.orderDetailId || it.purchaseOrderDetailId || 0))
              .filter((id: number) => id > 0)
          )
        );
        const orderNosWithoutDetailId: string[] = Array.from(
          new Set<string>(
            items
              .filter((it: any) => !(it.orderDetailId || it.purchaseOrderDetailId) && it.orderNo)
              .map((it: any) => String(it.orderNo).trim())
              .filter(Boolean)
          )
        );

        const prefetchedPoDetailsById =
          requestedDetailIds.length > 0
            ? await tx.purchaseOrderDetail.findMany({
                where: { id: { in: requestedDetailIds } },
                include: {
                  purchaseOrder: {
                    select: { id: true, orderNo: true, partnerId: true, partnerName: true },
                  },
                },
              })
            : [];
        const poDetailById = new Map(prefetchedPoDetailsById.map((d) => [d.id, d]));

        const prefetchedPoDetailsByNo =
          orderNosWithoutDetailId.length > 0
            ? await tx.purchaseOrderDetail.findMany({
                where: { purchaseOrder: { orderNo: { in: orderNosWithoutDetailId } } },
                include: {
                  purchaseOrder: {
                    select: { id: true, orderNo: true, partnerId: true, partnerName: true },
                  },
                },
              })
            : [];
        const poDetailsByOrderNo = new Map<string, typeof prefetchedPoDetailsByNo>();
        for (const pd of prefetchedPoDetailsByNo) {
          const ono = pd.purchaseOrder?.orderNo;
          if (!ono) continue;
          if (!poDetailsByOrderNo.has(ono)) poDetailsByOrderNo.set(ono, []);
          poDetailsByOrderNo.get(ono)!.push(pd);
        }

        // 0-2) 품목(Product) 일괄 사전 조회 (발주상세 productId 우선 반영)
        const candidateProdIds = new Set<number>();
        const candidateCodes = new Set<string>();
        const candidateNames = new Set<string>();
        for (const it of items) {
          const explicitPid = Number(it.productId || 0);
          if (explicitPid > 0) candidateProdIds.add(explicitPid);
          const did = Number(it.orderDetailId || it.purchaseOrderDetailId || 0);
          const pd = did > 0 ? poDetailById.get(did) : undefined;
          if (pd?.productId) candidateProdIds.add(pd.productId);
          if (it.productCode) candidateCodes.add(String(it.productCode));
          const nm = it.name || it.productName;
          if (nm) candidateNames.add(String(nm));
        }

        const productOrFilters: any[] = [];
        if (candidateProdIds.size > 0) productOrFilters.push({ id: { in: Array.from(candidateProdIds) } });
        if (candidateCodes.size > 0) productOrFilters.push({ productCode: { in: Array.from(candidateCodes) } });
        if (candidateNames.size > 0) productOrFilters.push({ name: { in: Array.from(candidateNames) } });

        const prefetchedProducts =
          productOrFilters.length > 0
            ? await tx.product.findMany({
                where: { OR: productOrFilters },
                orderBy: [{ isUsed: 'desc' }, { id: 'asc' }],
              })
            : [];

        const productById = new Map(prefetchedProducts.map((p) => [p.id, p]));
        const matByCode = new Map<string, (typeof prefetchedProducts)[number]>();
        const matByName = new Map<string, (typeof prefetchedProducts)[number]>();
        for (const p of prefetchedProducts) {
          if (p.category === '완성품' || p.category === '반제품') continue;
          if (p.productCode && !matByCode.has(p.productCode)) matByCode.set(p.productCode, p);
          if (p.name && !matByName.has(p.name)) matByName.set(p.name, p);
        }

        // 0-3) 각 항목의 Product & Partner 먼저 결정 -> Inventory/ProductPrice 일괄 사전 조회
        const resolvedProductByItem = new Map<any, (typeof prefetchedProducts)[number]>();
        const resolvedPartnerByItem = new Map<any, { id: string; name: string }>();

        for (const item of items) {
          const did = Number(item.orderDetailId || item.purchaseOrderDetailId || 0);
          const directPoDetail = did > 0 ? poDetailById.get(did) : undefined;

          let product =
            (directPoDetail?.productId ? productById.get(directPoDetail.productId) : undefined) ||
            (item.productId ? productById.get(Number(item.productId)) : undefined) ||
            null;

          if (!product || product.category === '완성품' || product.category === '반제품') {
            product =
              (item.productCode ? matByCode.get(String(item.productCode)) : undefined) ||
              (item.name || item.productName ? matByName.get(String(item.name || item.productName)) : undefined) ||
              null;
          }

          let itemPartnerId =
            item.partnerId ||
            directPoDetail?.purchaseOrder?.partnerId ||
            product?.partnerId ||
            fallbackPartnerId;
          let itemPartnerName =
            item.supplier ||
            item.partnerName ||
            directPoDetail?.purchaseOrder?.partnerName ||
            partnerName ||
            '';
          if (itemPartnerId && partnerById.has(itemPartnerId)) {
            const pt = partnerById.get(itemPartnerId)!;
            if (!itemPartnerName || itemPartnerName === '공급사') itemPartnerName = pt.name;
          } else if (itemPartnerName && partnerByName.has(itemPartnerName.trim())) {
            const pt = partnerByName.get(itemPartnerName.trim())!;
            itemPartnerId = pt.id;
            itemPartnerName = pt.name;
          } else {
            itemPartnerId = fallbackPartnerId;
          }

          if (!product) {
            product = await tx.product.create({
              data: {
                productCode: item.productCode || `P-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 100)}`,
                name: item.name || item.productName,
                spec: item.spec || '',
                unit: '봉',
                category: item.type || item.category || '원재료',
                partnerId: itemPartnerId,
                boxQty: Math.max(1, Number(item.unitQty || item.boxQty || 1)),
              },
            });
            productById.set(product.id, product);
            if (product.category !== '완성품' && product.category !== '반제품') {
              if (product.productCode && !matByCode.has(product.productCode)) matByCode.set(product.productCode, product);
              if (product.name && !matByName.has(product.name)) matByName.set(product.name, product);
            }
          }

          resolvedProductByItem.set(item, product);
          resolvedPartnerByItem.set(item, { id: itemPartnerId, name: itemPartnerName });
        }

        const activeProdIds: number[] = Array.from(
          new Set<number>(
            items
              .filter((it: any) => Number(it.recvQty ?? it.receivedQty ?? 0) > 0)
              .map((it: any) => resolvedProductByItem.get(it)!.id)
          )
        );

        const prefetchedInvs =
          activeProdIds.length > 0
            ? await tx.inventory.findMany({
                where: { productId: { in: activeProdIds } },
                orderBy: { id: 'asc' },
              })
            : [];
        const invsByProductId = new Map<number, typeof prefetchedInvs>();
        const stockSumByProductId = new Map<number, number>();
        for (const inv of prefetchedInvs) {
          if (!invsByProductId.has(inv.productId)) invsByProductId.set(inv.productId, []);
          invsByProductId.get(inv.productId)!.push(inv);
          stockSumByProductId.set(
            inv.productId,
            (stockSumByProductId.get(inv.productId) || 0) + (Number(inv.currentQty) || 0)
          );
        }

        const prefetchedPrices =
          !skipInventoryUpdate && activeProdIds.length > 0
            ? await tx.productPrice.findMany({
                where: { productId: { in: activeProdIds } },
                orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
              })
            : [];
        const pricesByProductId = new Map<number, typeof prefetchedPrices>();
        for (const pr of prefetchedPrices) {
          if (!pricesByProductId.has(pr.productId)) pricesByProductId.set(pr.productId, []);
          pricesByProductId.get(pr.productId)!.push(pr);
        }

        const updatedPoIds = new Set<number>();
        const ledgerRowsToCreate: any[] = [];
        const groupedDetails = new Map<
          string,
          { partnerId: string; partnerName: string; totalAmount: number; detailRecords: any[]; sampleItem: any }
        >();

        for (const item of items) {
          const receivedQty = Number(item.recvQty ?? item.receivedQty ?? 0);
          const isManualClose = Boolean(item.manualClose);
          const product = resolvedProductByItem.get(item)!;
          const resolvedPartner = resolvedPartnerByItem.get(item)!;
          const itemPartnerId = resolvedPartner.id;
          const itemPartnerName = resolvedPartner.name;

          const packUnit = normalizePackUnit(product.boxQty || item.unitQty || item.boxQty);
          const treatAsBox =
            isBoxUnitLabel(item.unit) ||
            (!isBagUnitLabel(item.unit) && !item.unit && packUnit > 1);
          const bagReceivedQty = treatAsBox ? receivedQty * packUnit : receivedQty;

          const unitPrice = Number(item.unitPrice || 0);
          const explicitBag = Number(item.bagPrice || 0);
          const bagUnitPrice =
            explicitBag > 0
              ? explicitBag
              : treatAsBox && packUnit > 1 && unitPrice > 0
                ? calcBagPriceFromBox(unitPrice, packUnit)
                : unitPrice;
          const amount = Math.round(receivedQty * unitPrice);

          const cleanLotNo = item.lotNo
            ? String(item.lotNo).replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, receivingDate.replace(/-/g, '').slice(2))
            : `LOT-${receivingDate.replace(/-/g, '')}-${product.productCode.slice(-4)}`;
          const expiryDate = normalizeDateYmd(item.expiryDate) || '';
          const rawWh = item.warehouse || product.warehouse || '상온';
          const warehouse = ['냉장1', '냉장2', '냉동', '상온', '부자재'].includes(rawWh)
            ? rawWh
            : rawWh.includes('냉동')
            ? '냉동'
            : rawWh.includes('냉장2')
            ? '냉장2'
            : rawWh.includes('냉장')
            ? '냉장1'
            : rawWh.includes('부재')
            ? '부자재'
            : '상온';
          const inspectResult =
            item.totalJudge === 'X' || item.inspectResult === '불합격' ? '불합격' : '합격';

          const groupKey = `${itemPartnerId}|${itemPartnerName}`;
          if (!groupedDetails.has(groupKey)) {
            groupedDetails.set(groupKey, {
              partnerId: itemPartnerId,
              partnerName: itemPartnerName,
              totalAmount: 0,
              detailRecords: [],
              sampleItem: item,
            });
          }
          const grp = groupedDetails.get(groupKey)!;
          grp.totalAmount += amount;

          const baseDetailRemark = item.remark || (item.carNo ? `차량:${item.carNo}` : '');
          const detailRemark = skipInventoryUpdate
            ? `${baseDetailRemark ? `${baseDetailRemark} · ` : ''}${SKIP_STOCK_TAG}`
            : baseDetailRemark;

          // 2) 입고 상세(ReceivingDetail) 기록 준비 (발주/입고 상세는 box 수량 및 box 단가 유지)
          grp.detailRecords.push({
            productId: product.id,
            productCode: product.productCode,
            productName: product.name,
            lotNo: cleanLotNo,
            expiryDate,
            receivedQty,
            unit: treatAsBox ? 'box' : (item.unit || product.unit || '봉'),
            unitPrice,
            amount,
            boxQty: packUnit,
            warehouse,
            inspectResult,
            remark: detailRemark,
          });

          // 3) 현재고 (Inventory) 원자적 반영 (skipInventoryUpdate 시 실사 반영된 재고 보존 위해 가산 생략)
          if (receivedQty > 0) {
            if (!skipInventoryUpdate) {
              if (bagUnitPrice > 0) {
                const pPrices = pricesByProductId.get(product.id) || [];
                const latestValid = pPrices.find((pr) => pr.purchasePrice > 0);
                const latestDate = latestValid ? normalizeDateYmd(latestValid.effectiveDate) : '';
                if (!latestValid || (receivingDate >= latestDate && Math.abs(latestValid.purchasePrice - bagUnitPrice) > 0.5)) {
                  const sameDay = pPrices.find((pr) => normalizeDateYmd(pr.effectiveDate) === receivingDate);
                  if (sameDay) {
                    const updatedPr = await tx.productPrice.update({
                      where: { id: sameDay.id },
                      data: { purchasePrice: bagUnitPrice, remark: `입고단가 반영 (${receivingDate})` },
                    });
                    sameDay.purchasePrice = updatedPr.purchasePrice;
                  } else {
                    const createdPr = await tx.productPrice.create({
                      data: {
                        productId: product.id,
                        purchasePrice: bagUnitPrice,
                        effectiveDate: receivingDate,
                        remark: `입고단가 반영 (${receivingDate})`,
                      },
                    });
                    pPrices.unshift(createdPr);
                    pricesByProductId.set(product.id, pPrices);
                  }
                }
              }

              const invList = invsByProductId.get(product.id) || [];
              const existingInventory =
                invList.find((inv) => inv.warehouse === warehouse) || invList[0] || null;

              if (existingInventory) {
                const prevQty = Number(existingInventory.currentQty) || 0;
                const nextQty = prevQty + bagReceivedQty;
                const finalBag = bagUnitPrice > 0 ? bagUnitPrice : (Number(existingInventory.unitPrice) || 0);
                const nextStockAmount = Math.round(nextQty * finalBag);
                const prevLastIn = normalizeDateYmd(existingInventory.lastInDate || '');
                const nextLastIn = prevLastIn && prevLastIn > receivingDate ? prevLastIn : receivingDate;
                await tx.inventory.update({
                  where: { id: existingInventory.id },
                  data: {
                    currentQty: nextQty,
                    stockAmount: nextStockAmount,
                    ...(finalBag > 0 ? { unitPrice: finalBag } : {}),
                    lastInDate: nextLastIn,
                    expiryDate,
                    lotNo: cleanLotNo,
                  },
                });
                existingInventory.currentQty = nextQty;
                existingInventory.unitPrice = finalBag;
                existingInventory.lastInDate = nextLastIn;
                stockSumByProductId.set(
                  product.id,
                  (stockSumByProductId.get(product.id) || 0) + bagReceivedQty
                );

                if (bagUnitPrice > 0) {
                  const siblingLots = invList.filter(
                    (lot) =>
                      lot.id !== existingInventory.id &&
                      Math.abs((Number(lot.unitPrice) || 0) - bagUnitPrice) > 0.01
                  );
                  for (const lot of siblingLots) {
                    await tx.inventory.update({
                      where: { id: lot.id },
                      data: {
                        unitPrice: bagUnitPrice,
                        stockAmount: Math.round((Number(lot.currentQty) || 0) * bagUnitPrice),
                      },
                    });
                    lot.unitPrice = bagUnitPrice;
                  }
                }
              } else {
                const createdInv = await tx.inventory.create({
                  data: {
                    productId: product.id,
                    productCode: product.productCode,
                    productName: product.name,
                    category: product.category || '원재료',
                    lotNo: cleanLotNo,
                    expiryDate,
                    warehouse: product.warehouse && ['냉장1', '냉장2', '냉동', '상온', '부자재'].includes(product.warehouse)
                      ? product.warehouse
                      : warehouse,
                    currentQty: bagReceivedQty,
                    unit: product.unit || '봉',
                    unitPrice: bagUnitPrice,
                    stockAmount: Math.round(bagReceivedQty * bagUnitPrice),
                    lastInDate: receivingDate,
                  },
                });
                invList.push(createdInv);
                invsByProductId.set(product.id, invList);
                stockSumByProductId.set(
                  product.id,
                  (stockSumByProductId.get(product.id) || 0) + bagReceivedQty
                );
              }
            }

            // 4) 자재수불부 (MaterialLedger) 일괄 적재 준비 (메모리 집계로 N+1 aggregate 제거)
            const ledgerCurrentQty = stockSumByProductId.get(product.id) ?? 0;
            ledgerRowsToCreate.push({
              ledgerDate: receivingDate,
              productId: product.id,
              productCode: product.productCode,
              productName: product.name,
              category: product.category || '원재료',
              unit: product.unit || '봉',
              carryOverQty: 0,
              inQty: bagReceivedQty,
              outQty: 0,
              adjustQty: 0,
              currentQty: ledgerCurrentQty,
              unitPrice: bagUnitPrice,
              stockAmount: Math.round(ledgerCurrentQty * bagUnitPrice),
              txnType: '정규입고',
              refNo: baseReceivingNo,
              remark: `[GSR입고${skipInventoryUpdate ? ` · ${SKIP_STOCK_TAG}` : ''}] ${itemPartnerName || ''} (LOT:${cleanLotNo},차량:${item.carNo || '-'},온도:${item.carTemp || '-'})`,
            });
          }

          // 5) ★ 발주서 파이프라인 연계: PurchaseOrderDetail 및 PurchaseOrder 잔량/상태 업데이트
          let poDetail: any = null;
          if (item.orderDetailId || item.purchaseOrderDetailId) {
            const detailId = Number(item.orderDetailId || item.purchaseOrderDetailId);
            poDetail = poDetailById.get(detailId) || null;
          } else if (item.orderNo) {
            const candidates = poDetailsByOrderNo.get(String(item.orderNo).trim()) || [];
            const itemName = item.name || item.productName;
            poDetail =
              candidates.find(
                (d) =>
                  d.productId === product.id ||
                  (product.productCode && d.productCode === product.productCode) ||
                  (itemName && d.productName === itemName)
              ) || null;
          }

          if (poDetail) {
            const currentRecv = poDetail.receivedQty || 0;
            const newReceivedQty = currentRecv + receivedQty;
            const newRemainQty = isManualClose
              ? 0
              : Math.max(0, (poDetail.orderQty || 0) - newReceivedQty);

            await tx.purchaseOrderDetail.update({
              where: { id: poDetail.id },
              data: {
                receivedQty: newReceivedQty,
                remainQty: newRemainQty,
              },
            });
            poDetail.receivedQty = newReceivedQty;
            poDetail.remainQty = newRemainQty;

            updatedPoIds.add(poDetail.purchaseOrderId);
          }
        }

        if (ledgerRowsToCreate.length > 0) {
          await tx.materialLedger.createMany({ data: ledgerRowsToCreate });
        }

        // 6) 갱신된 발주서들의 전체 상태 판정 (일괄 조회 후 업데이트)
        if (updatedPoIds.size > 0) {
          const allUpdatedPoDetails = await tx.purchaseOrderDetail.findMany({
            where: { purchaseOrderId: { in: Array.from(updatedPoIds) } },
            select: { purchaseOrderId: true, remainQty: true, receivedQty: true },
          });
          const detailsByPoId = new Map<number, typeof allUpdatedPoDetails>();
          for (const d of allUpdatedPoDetails) {
            if (!detailsByPoId.has(d.purchaseOrderId)) detailsByPoId.set(d.purchaseOrderId, []);
            detailsByPoId.get(d.purchaseOrderId)!.push(d);
          }
          for (const poId of updatedPoIds) {
            const details = detailsByPoId.get(poId) || [];
            const allDone = details.every((d) => (d.remainQty || 0) <= 0);
            const anyReceived = details.some((d) => (d.receivedQty || 0) > 0);
            const newPoStatus = allDone ? '입고완료' : anyReceived ? '부분입고' : '발주';
            await tx.purchaseOrder.update({
              where: { id: poId },
              data: { status: newPoStatus },
            });
          }
        }

        // 7) 거래처별 입고 마스터 헤더 및 상세 생성 (입고번호 중복 방지 포함)
        const nonEmptyGroups = Array.from(groupedDetails.values()).filter(
          (grp) => grp.detailRecords.length > 0
        );
        const existingRcRows = await tx.receiving.findMany({
          where: { receivingNo: { startsWith: baseReceivingNo } },
          select: { receivingNo: true },
        });
        const usedReceivingNos = new Set(existingRcRows.map((r) => r.receivingNo));

        const createdReceivings = [];
        let grpSeq = 1;
        for (const grp of nonEmptyGroups) {
          let rNo =
            nonEmptyGroups.length > 1
              ? `${baseReceivingNo}-${String(grpSeq++).padStart(2, '0')}`
              : baseReceivingNo;
          while (usedReceivingNos.has(rNo)) {
            rNo = `${baseReceivingNo}-${String(grpSeq++).padStart(2, '0')}`;
          }
          usedReceivingNos.add(rNo);

          const baseHeaderRemark = `차량: ${grp.sampleItem?.carNo || '-'}, 판정: ${grp.sampleItem?.totalJudge || 'O'} (총 ${grp.detailRecords.length}품목)`;
          const createdReceiving = await tx.receiving.create({
            data: {
              receivingNo: rNo,
              receivingDate,
              partnerId: grp.partnerId,
              partnerName: grp.partnerName || '',
              status: '입고',
              totalAmount: grp.totalAmount,
              remark: skipInventoryUpdate ? `${baseHeaderRemark} · ${SKIP_STOCK_TAG}` : baseHeaderRemark,
              createdBy,
              details: {
                create: grp.detailRecords,
              },
            },
            include: {
              details: true,
            },
          });
          createdReceivings.push(createdReceiving);
        }

        return createdReceivings.length === 1 ? createdReceivings[0] : createdReceivings;
      },
      { maxWait: 20000, timeout: 60000 }
    );

    await touchDashboardSnapshot();
    return NextResponse.json({
      success: true,
      message: skipInventoryUpdate
        ? `${receivingDate} 기준 입고전표·자재수불부·발주서 상태가 기록되었습니다. (실재고 가산 제외)`
        : `${receivingDate} 기준 입고가 정상 등록되었으며 현재고, 자재수불부, 발주서 잔량 및 상태에 즉시 동기화되었습니다.`,
      data: result,
    });
  } catch (error: any) {
    console.error('Failed to register receiving', error);
    return NextResponse.json(
      { success: false, error: error.message || '입고 등록에 실패하였습니다.' },
      { status: 500 }
    );
  }
}

// PUT /api/purchase/receiving
// 입고 내역 수정 (수량, 단가, 유통기한, 창고, LOT, 검수결과 등)
// 변경된 차이(delta)를 현재고(Inventory), 자재수불부(MaterialLedger), 발주서 잔량(PurchaseOrderDetail)에 즉시 원자적 반영
export async function PUT(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const { updates, detailId, status, remark } = body;

    const listToUpdate: any[] = Array.isArray(updates)
      ? updates
      : detailId
      ? [{ detailId, ...body }]
      : [];

    if (listToUpdate.length === 0) {
      return NextResponse.json(
        { success: false, error: '수정할 항목(updates 또는 detailId)이 필요합니다.' },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const updatedReceivingIds = new Set<number>();

      for (const item of listToUpdate) {
        const id = Number(item.detailId || item.id);
        if (!id) continue;

        const currentDetail = await tx.receivingDetail.findUnique({
          where: { id },
          include: { receiving: true, product: true },
        });

        if (!currentDetail) continue;

        const oldQty = Number(currentDetail.receivedQty || 0);
        const oldPrice = Number(currentDetail.unitPrice || 0);
        const oldAmt = Number(currentDetail.amount || 0);

        const newQty = item.receivedQty !== undefined ? Number(item.receivedQty) : oldQty;
        const newPrice = item.unitPrice !== undefined ? Number(item.unitPrice) : oldPrice;
        const newAmt = Math.round(newQty * newPrice);

        const newExpiry = item.expiryDate ?? currentDetail.expiryDate;
        const newWarehouse = item.warehouse ?? currentDetail.warehouse;
        const newLotNo = item.lotNo ?? currentDetail.lotNo;
        const newInspect = item.inspectResult ?? currentDetail.inspectResult;
        const wasStockSkipped = hasSkipStockMarker(currentDetail.remark, currentDetail.receiving?.remark);
        const rawNewRemark = item.remark ?? currentDetail.remark;
        const newRemark =
          wasStockSkipped && !hasSkipStockMarker(rawNewRemark)
            ? `${rawNewRemark ? `${rawNewRemark} · ` : ''}${SKIP_STOCK_TAG}`
            : rawNewRemark;

        const deltaQty = newQty - oldQty;
        const deltaAmt = newAmt - oldAmt;
        const packUnit = normalizePackUnit(currentDetail.product?.boxQty || currentDetail.boxQty);
        const treatAsBox =
          isBoxUnitLabel(currentDetail.unit) ||
          (!isBagUnitLabel(currentDetail.unit) && !currentDetail.unit && packUnit > 1);
        const deltaBagQty = treatAsBox ? deltaQty * packUnit : deltaQty;
        const newBagQty = treatAsBox ? newQty * packUnit : newQty;
        const newBagPrice =
          treatAsBox && packUnit > 1 && newPrice > 0
            ? calcBagPriceFromBox(newPrice, packUnit)
            : newPrice;

        // 1) ReceivingDetail 갱신
        await tx.receivingDetail.update({
          where: { id },
          data: {
            receivedQty: newQty,
            unitPrice: newPrice,
            amount: newAmt,
            expiryDate: newExpiry,
            warehouse: newWarehouse,
            lotNo: newLotNo,
            inspectResult: newInspect,
            remark: newRemark,
          },
        });

        updatedReceivingIds.add(currentDetail.receivingId);

        // 2) 현재고 (Inventory) 원자적 가감 (봉 수량 기준; 재고가산제외 전표는 실재고 변경 안 함)
        if (deltaQty !== 0 || deltaAmt !== 0 || newWarehouse !== currentDetail.warehouse || newExpiry !== currentDetail.expiryDate) {
          if (!wasStockSkipped) {
            const inv =
              (await tx.inventory.findFirst({
                where: {
                  productId: currentDetail.productId,
                  lotNo: currentDetail.lotNo,
                  warehouse: currentDetail.warehouse,
                },
              })) ||
              (await tx.inventory.findFirst({
                where: { productId: currentDetail.productId },
                orderBy: { id: 'asc' },
              }));

            if (inv) {
              const nextQty = (Number(inv.currentQty) || 0) + deltaBagQty;
              const finalBag = newBagPrice > 0 ? newBagPrice : (Number(inv.unitPrice) || 0);
              await tx.inventory.update({
                where: { id: inv.id },
                data: {
                  currentQty: nextQty,
                  stockAmount: Math.round(nextQty * finalBag),
                  ...(finalBag > 0 ? { unitPrice: finalBag } : {}),
                  warehouse: newWarehouse,
                  expiryDate: newExpiry,
                  lotNo: newLotNo,
                },
              });
            } else if (newQty > 0) {
              await tx.inventory.create({
                data: {
                  productId: currentDetail.productId,
                  productCode: currentDetail.productCode,
                  productName: currentDetail.productName,
                  category: currentDetail.product?.category || '원재료',
                  lotNo: newLotNo,
                  expiryDate: newExpiry,
                  warehouse: newWarehouse,
                  currentQty: newBagQty,
                  unit: currentDetail.product?.unit || '봉',
                  unitPrice: newBagPrice,
                  stockAmount: Math.round(newBagQty * newBagPrice),
                  lastInDate: normalizeDateYmd(currentDetail.receiving.receivingDate),
                },
              });
            }

            if (newBagPrice > 0 && Math.abs(newPrice - oldPrice) > 0.01) {
              const rDate = normalizeDateYmd(currentDetail.receiving.receivingDate);
              const pPrices = await tx.productPrice.findMany({
                where: { productId: currentDetail.productId },
                orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
                take: 5,
              });
              const latestValid = pPrices.find((pr) => pr.purchasePrice > 0);
              const latestDate = latestValid ? normalizeDateYmd(latestValid.effectiveDate) : '';
              if (!latestValid || rDate >= latestDate) {
                const sameDay = pPrices.find((pr) => normalizeDateYmd(pr.effectiveDate) === rDate);
                if (sameDay) {
                  await tx.productPrice.update({
                    where: { id: sameDay.id },
                    data: { purchasePrice: newBagPrice, remark: `입고수정 단가반영 (${rDate})` },
                  });
                } else {
                  await tx.productPrice.create({
                    data: {
                      productId: currentDetail.productId,
                      purchasePrice: newBagPrice,
                      effectiveDate: rDate,
                      remark: `입고수정 단가반영 (${rDate})`,
                    },
                  });
                }
              }
              const siblingLots = await tx.inventory.findMany({
                where: { productId: currentDetail.productId },
                select: { id: true, currentQty: true },
              });
              for (const lot of siblingLots) {
                await tx.inventory.update({
                  where: { id: lot.id },
                  data: {
                    unitPrice: newBagPrice,
                    stockAmount: Math.round((Number(lot.currentQty) || 0) * newBagPrice),
                  },
                });
              }
            }
          }

          // 3) 자재수불부 (MaterialLedger) 감사 로그
          if (deltaQty !== 0) {
            const totalStock = await tx.inventory.aggregate({
              where: { productId: currentDetail.productId },
              _sum: { currentQty: true },
            });
            const curBagQty = totalStock._sum.currentQty || newBagQty;
            await tx.materialLedger.create({
              data: {
                ledgerDate: normalizeDateYmd(currentDetail.receiving.receivingDate),
                productId: currentDetail.productId,
                productCode: currentDetail.productCode,
                productName: currentDetail.productName,
                category: currentDetail.product?.category || '원재료',
                unit: currentDetail.product?.unit || '봉',
                carryOverQty: 0,
                inQty: deltaBagQty > 0 ? deltaBagQty : 0,
                outQty: deltaBagQty < 0 ? Math.abs(deltaBagQty) : 0,
                adjustQty: deltaBagQty,
                currentQty: curBagQty,
                unitPrice: newBagPrice,
                stockAmount: Math.round(curBagQty * newBagPrice),
                txnType: '입고수정',
                refNo: currentDetail.receiving.receivingNo,
                remark: `[입고수량수정] ${oldQty} → ${newQty} (${deltaQty > 0 ? '+' : ''}${deltaQty}box / ${deltaBagQty > 0 ? '+' : ''}${deltaBagQty}봉)`,
              },
            });
          }

          // 4) 발주서 잔량 동기화 (동일 품목/협력사 기준 실제 발주 이력 우선 매칭)
          const poDetail = await tx.purchaseOrderDetail.findFirst({
            where: {
              AND: [
                {
                  OR: [
                    { productId: currentDetail.productId },
                    { productCode: currentDetail.productCode },
                    { productName: currentDetail.productName },
                  ],
                },
                ...(deltaQty < 0 ? [{ receivedQty: { gt: 0 } }] : []),
              ],
            },
            orderBy: { id: 'desc' },
          });

          if (poDetail) {
            const updatedRecvQty = Math.max(0, (poDetail.receivedQty || 0) + deltaQty);
            const updatedRemainQty = Math.max(0, (poDetail.orderQty || 0) - updatedRecvQty);
            await tx.purchaseOrderDetail.update({
              where: { id: poDetail.id },
              data: {
                receivedQty: updatedRecvQty,
                remainQty: updatedRemainQty,
              },
            });

            const allDetails = await tx.purchaseOrderDetail.findMany({
              where: { purchaseOrderId: poDetail.purchaseOrderId },
            });
            const allDone = allDetails.every((d) => (d.remainQty || 0) <= 0);
            const anyDone = allDetails.some((d) => (d.receivedQty || 0) > 0);
            await tx.purchaseOrder.update({
              where: { id: poDetail.purchaseOrderId },
              data: { status: allDone ? '입고완료' : anyDone ? '부분입고' : '발주' },
            });
          }
        }
      }

      // 5) Receiving 헤더 공급가액 및 비고 재계산
      for (const rId of updatedReceivingIds) {
        const sumResult = await tx.receivingDetail.aggregate({
          where: { receivingId: rId },
          _sum: { amount: true },
        });
        await tx.receiving.update({
          where: { id: rId },
          data: {
            totalAmount: sumResult._sum.amount || 0,
            ...(remark ? { remark } : {}),
            ...(status ? { status } : {}),
          },
        });
      }

      return { updatedCount: listToUpdate.length };
    }, { maxWait: 20000, timeout: 60000 });

    await touchDashboardSnapshot();
    return NextResponse.json({
      success: true,
      message: `${result.updatedCount}건의 입고 내역이 안전하게 수정되었으며 재고 및 발주 잔량에 즉시 동기화되었습니다.`,
    });
  } catch (error: any) {
    console.error('Failed to update receiving', error);
    return NextResponse.json(
      { success: false, error: error.message || '입고 수정 처리에 실패하였습니다.' },
      { status: 500 }
    );
  }
}

// DELETE /api/purchase/receiving
// 입고 취소 / 롤백 (Receiving 또는 개별 ReceivingDetail)
// 현재고(Inventory)에서 입고수량 원상 차감, 발주서 잔량(remainQty) 복원, 상태를 '취소'로 전환
export async function DELETE(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'delete' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const {
      receivingIds = [],
      detailIds = [],
      cancelReason = '사용자 입고취소 및 재고 롤백',
      hardDelete = false,
    } = body;
    const cancelDate = kstToday();

    if (receivingIds.length === 0 && detailIds.length === 0) {
      return NextResponse.json(
        { success: false, error: '취소할 대상(receivingIds 또는 detailIds)을 선택해주세요.' },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      let cancelledCount = 0;

      // 1) 전체 전표(Receiving) 취소 처리
      for (const rId of receivingIds) {
        const receiving = await tx.receiving.findUnique({
          where: { id: Number(rId) },
          include: { details: { include: { product: true } } },
        });

        if (!receiving || receiving.status === '취소') continue;

        for (const dt of receiving.details) {
          const packUnit = normalizePackUnit(dt.product?.boxQty || dt.boxQty);
          const treatAsBox =
            isBoxUnitLabel(dt.unit) || (!isBagUnitLabel(dt.unit) && !dt.unit && packUnit > 1);
          const dtBagQty = treatAsBox ? dt.receivedQty * packUnit : dt.receivedQty;
          const dtBagPrice =
            treatAsBox && packUnit > 1 && dt.unitPrice > 0
              ? calcBagPriceFromBox(dt.unitPrice, packUnit)
              : dt.unitPrice;

          const wasStockSkipped = hasSkipStockMarker(dt.remark, receiving.remark);
          let afterInvQty = 0;
          let afterUnitPrice = dtBagPrice;

          // 재고 차감 (실재고 가산 제외 전표였던 경우 차감 생략)
          if (!wasStockSkipped) {
            const inv =
              (await tx.inventory.findFirst({
                where: {
                  productId: dt.productId,
                  lotNo: dt.lotNo,
                  warehouse: dt.warehouse,
                },
              })) ||
              (await tx.inventory.findFirst({
                where: { productId: dt.productId },
                orderBy: { id: 'asc' },
              }));
            if (inv) {
              const nextQty = (Number(inv.currentQty) || 0) - dtBagQty;
              const unitP = Number(inv.unitPrice) || dtBagPrice || 0;
              afterInvQty = nextQty;
              afterUnitPrice = unitP;
              await tx.inventory.update({
                where: { id: inv.id },
                data: {
                  currentQty: nextQty,
                  stockAmount: Math.round(nextQty * unitP),
                },
              });
            }
          }

          // 발주서 잔량 복원 (동일 거래처 우선, 실제 입고수량 기록이 있는 발주 상세 복원)
          const poDetail =
            (await tx.purchaseOrderDetail.findFirst({
              where: {
                receivedQty: { gt: 0 },
                purchaseOrder: { partnerId: receiving.partnerId },
                OR: [
                  { productId: dt.productId },
                  { productCode: dt.productCode },
                  { productName: dt.productName },
                ],
              },
              orderBy: { id: 'desc' },
            })) ||
            (await tx.purchaseOrderDetail.findFirst({
              where: {
                receivedQty: { gt: 0 },
                OR: [
                  { productId: dt.productId },
                  { productCode: dt.productCode },
                  { productName: dt.productName },
                ],
              },
              orderBy: { id: 'desc' },
            }));

          if (poDetail) {
            const newRecv = Math.max(0, (poDetail.receivedQty || 0) - dt.receivedQty);
            await tx.purchaseOrderDetail.update({
              where: { id: poDetail.id },
              data: {
                receivedQty: newRecv,
                remainQty: (poDetail.remainQty || 0) + dt.receivedQty,
              },
            });
            const poDetails = await tx.purchaseOrderDetail.findMany({
              where: { purchaseOrderId: poDetail.purchaseOrderId },
            });
            const anyRecv = poDetails.some((d) => (d.receivedQty || 0) > 0);
            const allDone = poDetails.every((d) => (d.remainQty || 0) <= 0);
            await tx.purchaseOrder.update({
              where: { id: poDetail.purchaseOrderId },
              data: { status: allDone ? '입고완료' : anyRecv ? '부분입고' : '발주' },
            });
          }

          // 수불부 감사 기록
          await tx.materialLedger.create({
            data: {
              ledgerDate: normalizeDateYmd(receiving.receivingDate),
              productId: dt.productId,
              productCode: dt.productCode,
              productName: dt.productName,
              category: dt.product?.category || '원재료',
              unit: dt.product?.unit || '봉',
              carryOverQty: 0,
              inQty: 0,
              outQty: dtBagQty,
              adjustQty: -dtBagQty,
              currentQty: afterInvQty,
              unitPrice: afterUnitPrice,
              stockAmount: Math.round(afterInvQty * afterUnitPrice),
              txnType: '입고취소',
              refNo: receiving.receivingNo,
              remark: `[입고취소] ${cancelReason}`,
            },
          });
        }

        await tx.receiving.update({
          where: { id: receiving.id },
          data: {
            status: '취소',
            cancelReason,
            cancelDate,
          },
        });
        cancelledCount++;
      }

      // 2) 개별 Detail 취소 (또는 hardDelete=true 시 안전 롤백 후 완전 삭제) 처리
      for (const dtId of detailIds) {
        const dt = await tx.receivingDetail.findUnique({
          where: { id: Number(dtId) },
          include: { receiving: true, product: true },
        });

        if (!dt) continue;
        if (dt.receivedQty <= 0) {
          if (hardDelete) {
            await tx.receivingDetail.delete({ where: { id: dt.id } });
            const left = await tx.receivingDetail.findMany({
              where: { receivingId: dt.receivingId },
              select: { amount: true },
            });
            if (left.length === 0) {
              await tx.receiving.delete({ where: { id: dt.receivingId } });
            } else {
              await tx.receiving.update({
                where: { id: dt.receivingId },
                data: { totalAmount: left.reduce((s, d) => s + (Number(d.amount) || 0), 0) },
              });
            }
            cancelledCount++;
          }
          continue;
        }

        const packUnit = normalizePackUnit(dt.product?.boxQty || dt.boxQty);
        const treatAsBox =
          isBoxUnitLabel(dt.unit) || (!isBagUnitLabel(dt.unit) && !dt.unit && packUnit > 1);
        const dtBagQty = treatAsBox ? dt.receivedQty * packUnit : dt.receivedQty;
        const dtBagPrice =
          treatAsBox && packUnit > 1 && dt.unitPrice > 0
            ? calcBagPriceFromBox(dt.unitPrice, packUnit)
            : dt.unitPrice;

        const wasStockSkipped = hasSkipStockMarker(dt.remark, dt.receiving?.remark);
        let afterInvQty = 0;
        let afterUnitPrice = dtBagPrice;

        // 재고 차감 (실재고 가산 제외 전표였던 경우 차감 생략)
        if (!wasStockSkipped) {
          const inv =
            (await tx.inventory.findFirst({
              where: {
                productId: dt.productId,
                lotNo: dt.lotNo,
                warehouse: dt.warehouse,
              },
            })) ||
            (await tx.inventory.findFirst({
              where: { productId: dt.productId },
              orderBy: { id: 'asc' },
            }));
          if (inv) {
            const nextQty = (Number(inv.currentQty) || 0) - dtBagQty;
            const unitP = Number(inv.unitPrice) || dtBagPrice || 0;
            afterInvQty = nextQty;
            afterUnitPrice = unitP;
            await tx.inventory.update({
              where: { id: inv.id },
              data: {
                currentQty: nextQty,
                stockAmount: Math.round(nextQty * unitP),
              },
            });
          }
        }

        // 발주서 잔량 복원 (동일 거래처 우선, 실제 입고수량 기록이 있는 발주 상세 복원)
        const poDetail =
          (await tx.purchaseOrderDetail.findFirst({
            where: {
              receivedQty: { gt: 0 },
              ...(dt.receiving?.partnerId ? { purchaseOrder: { partnerId: dt.receiving.partnerId } } : {}),
              OR: [
                { productId: dt.productId },
                { productCode: dt.productCode },
                { productName: dt.productName },
              ],
            },
            orderBy: { id: 'desc' },
          })) ||
          (await tx.purchaseOrderDetail.findFirst({
            where: {
              receivedQty: { gt: 0 },
              OR: [
                { productId: dt.productId },
                { productCode: dt.productCode },
                { productName: dt.productName },
              ],
            },
            orderBy: { id: 'desc' },
          }));
        if (poDetail) {
          const newRecv = Math.max(0, (poDetail.receivedQty || 0) - dt.receivedQty);
          await tx.purchaseOrderDetail.update({
            where: { id: poDetail.id },
            data: {
              receivedQty: newRecv,
              remainQty: (poDetail.remainQty || 0) + dt.receivedQty,
            },
          });
          const poDetails = await tx.purchaseOrderDetail.findMany({
            where: { purchaseOrderId: poDetail.purchaseOrderId },
          });
          const anyRecv = poDetails.some((d) => (d.receivedQty || 0) > 0);
          const allDone = poDetails.every((d) => (d.remainQty || 0) <= 0);
          await tx.purchaseOrder.update({
            where: { id: poDetail.purchaseOrderId },
            data: { status: allDone ? '입고완료' : anyRecv ? '부분입고' : '발주' },
          });
        }

        // 수불부 개별 취소 감사 기록
        await tx.materialLedger.create({
          data: {
            ledgerDate: normalizeDateYmd(dt.receiving?.receivingDate || cancelDate),
            productId: dt.productId,
            productCode: dt.productCode,
            productName: dt.productName,
            category: dt.product?.category || '원재료',
            unit: dt.product?.unit || '봉',
            carryOverQty: 0,
            inQty: 0,
            outQty: dtBagQty,
            adjustQty: -dtBagQty,
            currentQty: afterInvQty,
            unitPrice: afterUnitPrice,
            stockAmount: Math.round(afterInvQty * afterUnitPrice),
            txnType: '입고취소',
            refNo: dt.receiving?.receivingNo || `RC-DT-${dt.id}`,
            remark: `[품목입고취소] ${cancelReason}`,
          },
        });

        if (hardDelete) {
          await tx.receivingDetail.delete({ where: { id: dt.id } });
          const remainingDetails = await tx.receivingDetail.findMany({
            where: { receivingId: dt.receivingId },
            select: { receivedQty: true, amount: true },
          });
          if (remainingDetails.length === 0) {
            await tx.receiving.delete({ where: { id: dt.receivingId } });
          } else {
            const totalAmt = remainingDetails.reduce(
              (sum, d) => sum + (Number(d.amount) || 0),
              0
            );
            const allCancelled = remainingDetails.every((d) => (Number(d.receivedQty) || 0) <= 0);
            await tx.receiving.update({
              where: { id: dt.receivingId },
              data: {
                totalAmount: totalAmt,
                ...(allCancelled ? { status: '취소' } : {}),
              },
            });
          }
        } else {
          await tx.receivingDetail.update({
            where: { id: dt.id },
            data: {
              receivedQty: 0,
              amount: 0,
              remark: `[품목취소] ${cancelReason} · ${dt.remark || ''}`,
            },
          });

          // 부모 전표 합계 및 상태 재계산 (전 품목 취소 시 전표 상태도 '취소'로 전환)
          const remainingDetails = await tx.receivingDetail.findMany({
            where: { receivingId: dt.receivingId },
            select: { receivedQty: true, amount: true },
          });
          const totalAmt = remainingDetails.reduce(
            (sum, d) => sum + (Number(d.amount) || 0),
            0
          );
          const allCancelled =
            remainingDetails.length > 0 &&
            remainingDetails.every((d) => (Number(d.receivedQty) || 0) <= 0);
          await tx.receiving.update({
            where: { id: dt.receivingId },
            data: {
              totalAmount: totalAmt,
              ...(allCancelled ? { status: '취소' } : {}),
            },
          });
        }

        cancelledCount++;
      }

      return { cancelledCount };
    }, { maxWait: 20000, timeout: 60000 });

    await touchDashboardSnapshot();
    return NextResponse.json({
      success: true,
      message: hardDelete
        ? `${result.cancelledCount}건의 입고 항목이 안전 롤백 후 완전 삭제되었습니다.`
        : `${result.cancelledCount}건의 입고 항목이 정상 취소(롤백)되어 재고 및 발주 잔량에 즉시 반영되었습니다.`,
    });
  } catch (error: any) {
    console.error('Failed to cancel receiving', error);
    return NextResponse.json(
      { success: false, error: error.message || '입고 취소에 실패했습니다.' },
      { status: 500 }
    );
  }
}
