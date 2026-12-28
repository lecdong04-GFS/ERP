import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { invalidateEstimatedUsageCache } from '@/lib/gfs/estimatedUsage';
import { touchDashboardSnapshot } from '@/lib/dashboard/touch';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface SurveySaveItemInput {
  productId?: number | null;
  productCode?: string;
  warehouse?: string;
  supplier?: string;
  name?: string;
  unit?: string;
  boxQty?: number;
  price?: number;
  boxes?: number;
  pieces?: number;
  totalBags?: number;
  orderBags?: number;
  expiryDate?: string;
  remark?: string;
}

/**
 * POST /api/inventory/survey-save
 * 신양식 일일 재고조사표 화면 직접 입력분 저장
 * - 창고별 부분 저장 지원 (다른 창고 스냅샷 보존)
 * - InventorySnapshot 업서트 + Inventory 실재고 즉시 동기화
 */
export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'inventory', action: 'write' });
  if (auth.error) return auth.error;
  const me = auth.user;

  try {
    const body = await req.json();
    const date = String(body.date || '').trim();
    const warehouseLabel = String(body.warehouse || '전체').trim();
    const items = Array.isArray(body.items) ? (body.items as SurveySaveItemInput[]) : [];

    if (!DATE_RE.test(date)) {
      return NextResponse.json(
        { success: false, error: '올바른 조사일자(YYYY-MM-DD)가 필요합니다.' },
        { status: 400 },
      );
    }
    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: '저장할 품목이 없습니다.' },
        { status: 400 },
      );
    }

    const syncLiveInventory = body.syncLiveInventory !== false;
    const createdBy = String(me.name || me.loginId || '담당자');

    // 매칭 대상 품목 메타 1회 조회
    const productIds = Array.from(
      new Set(items.map((x) => Number(x.productId)).filter((n) => Number.isFinite(n) && n > 0)),
    );

    const [products, existingInvs] = await Promise.all([
      productIds.length > 0
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: {
              id: true,
              productCode: true,
              name: true,
              category: true,
              warehouse: true,
              unit: true,
              spec: true,
              boxQty: true,
              safetyStockQty: true,
            },
          })
        : Promise.resolve([]),
      productIds.length > 0
        ? prisma.inventory.findMany({
            where: { productId: { in: productIds } },
            select: { id: true, productId: true, warehouse: true, currentQty: true, unitPrice: true, expiryDate: true },
          })
        : Promise.resolve([]),
    ]);

    const prodById = new Map(products.map((p) => [p.id, p]));
    const invsByProdId = new Map<number, typeof existingInvs>();
    for (const inv of existingInvs) {
      if (inv.productId == null) continue;
      const arr = invsByProdId.get(inv.productId) || [];
      arr.push(inv);
      invsByProdId.set(inv.productId, arr);
    }

    const result = await prisma.$transaction(
      async (tx) => {
        let snapCount = 0;
        let invUpdatedCount = 0;
        let skippedUnmatched = 0;
        const processedProdIds = new Set<number>();

        for (const raw of items) {
          const pid = Number(raw.productId);
          if (!Number.isFinite(pid) || pid <= 0) {
            skippedUnmatched++;
            continue;
          }
          const prod = prodById.get(pid);
          if (!prod) {
            skippedUnmatched++;
            continue;
          }

          const wh = String(raw.warehouse || prod.warehouse || '상온').trim();
          const packUnit = Math.max(1, Number(raw.boxQty || prod.boxQty || 1));
          const boxCount = Math.max(0, Number(raw.boxes) || 0);
          const pieceCount = Math.max(0, Number(raw.pieces) || 0);
          const totalQty =
            raw.totalBags !== undefined && Number.isFinite(Number(raw.totalBags))
              ? Math.max(0, Math.round(Number(raw.totalBags) * 100) / 100)
              : Math.round((boxCount * packUnit + pieceCount) * 100) / 100;

          const price = Math.max(0, Number(raw.price) || 0);
          const stockAmount = Math.round(totalQty * price);
          const expiryDate = String(raw.expiryDate || '').trim();
          const remarkText = String(raw.remark || `${date} 화면 재고조사표 반영`).trim();
          const dailyUsage = Math.max(0, Number(raw.orderBags) || 0);
          const safeCode = prod.productCode || String(raw.productCode || `PROD-${pid}`);

          // 1) InventorySnapshot 업서트 (다른 창고 보존)
          const existingSnap = await tx.inventorySnapshot.findFirst({
            where: {
              snapshotDate: date,
              OR: [
                { productId: pid, warehouse: wh },
                { productCode: safeCode, warehouse: wh },
              ],
            },
            select: { id: true, unitPrice: true, dailyUsage: true, expiryDate: true },
          });

          const effectivePrice = price > 0 ? price : Number(existingSnap?.unitPrice || 0);
          const effectiveAmount = Math.round(totalQty * effectivePrice);
          const effectiveExpiry = expiryDate || existingSnap?.expiryDate || '';

          if (existingSnap) {
            await tx.inventorySnapshot.update({
              where: { id: existingSnap.id },
              data: {
                productId: pid,
                productName: prod.name,
                category: prod.category || '',
                packUnit,
                boxQty: boxCount,
                pieceQty: pieceCount,
                currentQty: totalQty,
                dailyUsage: dailyUsage > 0 ? dailyUsage : existingSnap.dailyUsage,
                unit: prod.unit || String(raw.unit || '봉'),
                unitPrice: effectivePrice,
                stockAmount: effectiveAmount,
                expiryDate: effectiveExpiry,
                vendor: String(raw.supplier || ''),
                remark: remarkText,
                createdBy,
              },
            });
          } else {
            await tx.inventorySnapshot.create({
              data: {
                snapshotDate: date,
                productId: pid,
                productCode: safeCode,
                productName: prod.name,
                category: prod.category || '',
                warehouse: wh,
                lotNo: '',
                expiryDate: effectiveExpiry,
                currentQty: totalQty,
                dailyUsage,
                packUnit,
                boxQty: boxCount,
                pieceQty: pieceCount,
                unit: prod.unit || String(raw.unit || '봉'),
                unitPrice: effectivePrice,
                stockAmount: effectiveAmount,
                safetyStock: Number(prod.safetyStockQty || 0),
                inboundDate: '',
                vendor: String(raw.supplier || ''),
                itemCode: safeCode,
                itemType: '',
                spec: prod.spec || '',
                remark: remarkText,
                createdBy,
              },
            });
          }
          snapCount++;

          // 2) 실재고(Inventory) 동기화 (같은 productId 중복 행 방지: 해당 창고 우선 1건만 갱신)
          if (syncLiveInventory && !processedProdIds.has(pid)) {
            processedProdIds.add(pid);
            const candidates = invsByProdId.get(pid) || [];
            const targetInv =
              candidates.find((c) => c.warehouse === wh) ||
              candidates.find((c) => c.warehouse === prod.warehouse) ||
              candidates[0];

            if (targetInv) {
              const invPrice =
                effectivePrice > 0 ? effectivePrice : Number(targetInv.unitPrice || 0);
              await tx.inventory.update({
                where: { id: targetInv.id },
                data: {
                  currentQty: totalQty,
                  unitPrice: invPrice,
                  stockAmount: Math.round(totalQty * invPrice),
                  expiryDate: effectiveExpiry || targetInv.expiryDate || '',
                  remark: `${date} 화면 재고조사표 반영`,
                },
              });
              // 동일 창고 내 구 품명/구 LOT 중복 행이 남아있으면 이중합산 방지를 위해 0 정리
              const sameWhDups = candidates.filter(
                (c) =>
                  c.id !== targetInv.id &&
                  c.warehouse === targetInv.warehouse &&
                  Number(c.currentQty || 0) !== 0
              );
              for (const dup of sameWhDups) {
                await tx.inventory.update({
                  where: { id: dup.id },
                  data: {
                    currentQty: 0,
                    stockAmount: 0,
                    remark: `${date} 중복행 자동 정리 (정본 ID:${targetInv.id})`,
                  },
                });
              }
              invUpdatedCount++;
            }
          }
        }

        return { snapCount, invUpdatedCount, skippedUnmatched };
      },
      { maxWait: 20000, timeout: 60000 },
    );

    invalidateEstimatedUsageCache();
    if (syncLiveInventory) {
      await touchDashboardSnapshot();
    }

    await prisma.systemLog
      .create({
        data: {
          logDate: new Date().toISOString(),
          userId: Number(me.id) || undefined,
          loginId: String(me.loginId || ''),
          userName: String(me.name || ''),
          action: '화면재고조사표저장',
          menuId: 'inv-raw-mat-stocktake',
          menuName: '원부재료재고실사(GSR)',
          detail: `${createdBy} ${date} [${warehouseLabel}] 조사표 ${result.snapCount}건 저장 / 실재고 ${result.invUpdatedCount}건 반영`,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      date,
      ...result,
      message: `${date} [${warehouseLabel}] ${result.snapCount}건 저장 완료 (실재고 ${result.invUpdatedCount}건 즉시 반영${result.skippedUnmatched > 0 ? `, 미연결 ${result.skippedUnmatched}건 제외` : ''}).`,
    });
  } catch (err: any) {
    console.error('[POST /api/inventory/survey-save] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '재고조사표 저장 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
