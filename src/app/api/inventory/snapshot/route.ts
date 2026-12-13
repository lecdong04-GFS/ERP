import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { normName } from '@/lib/gfs/norm';
import {
  calcBoxPrice,
  normalizePackUnit,
  pickLatestValidPurchasePrice,
  resolveBagPrice,
  toBagQty,
} from '@/lib/gfs/pricing';
import { invalidateEstimatedUsageCache } from '@/lib/gfs/estimatedUsage';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/inventory/snapshot?date=YYYY-MM-DD → 해당 일자 스냅샷 (없으면 exists:false)
// GET /api/inventory/snapshot?latest=1 → 최신 스냅샷 일자
// GET /api/inventory/snapshot?dates=1 → 저장된 전체 스냅샷 일자 목록
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    if (searchParams.get('dates') === '1') {
      const dates = await prisma.inventorySnapshot.groupBy({
        by: ['snapshotDate'],
        _count: { _all: true },
        orderBy: { snapshotDate: 'desc' },
      });
      return NextResponse.json({
        success: true,
        data: dates.map((d) => ({
          date: d.snapshotDate,
          count: d._count._all,
        })),
      });
    }
    if (searchParams.get('latest') === '1') {
      const latest = await prisma.inventorySnapshot.findFirst({
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      });
      return NextResponse.json({ success: true, data: { date: latest?.snapshotDate ?? null } });
    }
    const prevTo = searchParams.get('prevTo') || '';
    if (prevTo) {
      if (!DATE_RE.test(prevTo)) {
        return NextResponse.json({ success: false, error: 'prevTo 파라미터가 올바르지 않습니다. (YYYY-MM-DD)' }, { status: 400 });
      }
      const prevDateRow = await prisma.inventorySnapshot.findFirst({
        where: { snapshotDate: { lt: prevTo } },
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      });
      if (prevDateRow?.snapshotDate) {
        const rows = await prisma.inventorySnapshot.findMany({
          where: { snapshotDate: prevDateRow.snapshotDate },
          select: {
            productName: true,
            warehouse: true,
            currentQty: true,
            boxQty: true,
            packUnit: true,
            pieceQty: true,
          },
          orderBy: [{ warehouse: 'asc' }, { productName: 'asc' }],
        });
        return NextResponse.json({
          success: true,
          data: {
            date: prevDateRow.snapshotDate,
            exists: rows.length > 0,
            rows,
          },
        });
      }
      return NextResponse.json({
        success: true,
        data: {
          date: null,
          exists: false,
          rows: [],
        },
      });
    }
    const date = searchParams.get('date') || '';
    if (!DATE_RE.test(date)) {
      return NextResponse.json({ success: false, error: 'date 파라미터가 필요합니다. (YYYY-MM-DD)' }, { status: 400 });
    }
    const [rows, receivings] = await Promise.all([
      prisma.inventorySnapshot.findMany({
        where: { snapshotDate: date },
        include: {
          product: {
            include: {
              partner: true,
              prices: { orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }], take: 10 },
            },
          },
        },
        orderBy: [{ warehouse: 'asc' }, { productName: 'asc' }],
      }),
      prisma.receiving.findMany({
        where: {
          receivingDate: date,
          status: { not: '취소' },
        },
        select: {
          details: {
            select: {
              productId: true,
              warehouse: true,
              receivedQty: true,
              unit: true,
              boxQty: true,
              product: { select: { boxQty: true } },
            },
          },
        },
      }),
    ]);

    const inQtyByWhProd = new Map<string, number>();
    const inQtyByProd = new Map<number, number>();
    for (const rec of receivings) {
      for (const d of rec.details) {
        if (!d.productId) continue;
        const pUnit = normalizePackUnit(d.product?.boxQty || d.boxQty);
        const recvBags = toBagQty(Number(d.receivedQty) || 0, d.unit, pUnit);
        const whKey = `${d.productId}_${d.warehouse || ''}`;
        inQtyByWhProd.set(whKey, (inQtyByWhProd.get(whKey) || 0) + recvBags);
        inQtyByProd.set(d.productId, (inQtyByProd.get(d.productId) || 0) + recvBags);
      }
    }

    const enrichedRows = rows.map((r) => {
      const packUnit = normalizePackUnit(r.packUnit || r.product?.boxQty);
      const bagPrice = resolveBagPrice({
        snapshotUnitPrice: r.unitPrice,
        masterBagPrice: pickLatestValidPurchasePrice(r.product?.prices),
      });
      const inQty = r.productId
        ? (inQtyByWhProd.get(`${r.productId}_${r.warehouse || ''}`) ??
           inQtyByProd.get(r.productId) ??
           0)
        : 0;
      return {
        ...r,
        packUnit,
        targetOrderDays: Number(r.product?.targetOrderDays) || 0,
        unitPrice: bagPrice,
        bagPrice,
        boxPrice: calcBoxPrice(bagPrice, packUnit),
        inQty,
      };
    });
    return NextResponse.json({ success: true, data: { date, exists: enrichedRows.length > 0, rows: enrichedRows } });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '스냅샷 조회 실패' },
      { status: 500 }
    );
  }
}

// POST /api/inventory/snapshot — 일자별 스냅샷 저장 (같은 날짜는 통째로 교체, 멱등)
// body: { date, rows: [{productCode?, productName, warehouse, ...}], createdBy? }
export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'inventory', action: 'write' });
  if (auth.error) return auth.error;
  const me = auth.user;

  try {
    const body = await req.json();
    const date: string = String(body.date || '');
    const rows = body.rows as any[];
    if (!DATE_RE.test(date)) {
      return NextResponse.json({ success: false, error: 'date 파라미터가 필요합니다. (YYYY-MM-DD)' }, { status: 400 });
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ success: false, error: '저장할 스냅샷 내역이 없습니다.' }, { status: 400 });
    }

    // N+1 쿼리 제거: 전체 품목 1회 조회 후 메모리 매칭
    const allProducts = await prisma.product.findMany({
      where: { category: { notIn: ['완성품', '반제품'] } },
      orderBy: [{ isUsed: 'desc' }, { id: 'asc' }],
      select: { id: true, productCode: true, name: true, category: true, warehouse: true, unit: true, spec: true },
    });
    const prodByCode = new Map(allProducts.map((p) => [p.productCode, p]));
    const prodByName = new Map<string, (typeof allProducts)[number]>();
    const prodByNorm = new Map<string, (typeof allProducts)[number]>();
    allProducts.forEach((p) => {
      if (!prodByName.has(p.name)) prodByName.set(p.name, p);
      const nk = normName(p.name);
      if (nk && !prodByNorm.has(nk)) prodByNorm.set(nk, p);
    });

    const createdBy = String(body.createdBy || `${me.name || me.loginId || '담당자'}`);
    const data: any[] = [];
    const seenKeys = new Map<string, number>();

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const rawCode = String(r.productCode || r.itemCode || '').trim();
      const productName = String(r.productName || r.itemName || '').trim();
      if (!rawCode && !productName) continue;
      const nmNorm = productName ? normName(productName) : '';
      const product =
        (rawCode ? prodByCode.get(rawCode) : undefined) ||
        (productName ? prodByName.get(productName) : undefined) ||
        (nmNorm ? prodByNorm.get(nmNorm) : undefined) ||
        null;
      const qty = Number(r.currentQty) || 0;
      const price = Number(r.unitPrice) || 0;
      const warehouse = String(r.warehouse || r.whName || product?.warehouse || '상온');
      const baseCode = rawCode || product?.productCode || `SNAP-${idx + 1}`;
      const uniqKey = `${baseCode}||${warehouse}`;
      const dupCount = seenKeys.get(uniqKey) || 0;
      seenKeys.set(uniqKey, dupCount + 1);
      // @@unique([snapshotDate, productCode, warehouse]) 충돌 방지 (다중 LOT 등)
      const safeProductCode = dupCount === 0 ? baseCode : `${baseCode}#${dupCount + 1}`;

      data.push({
        snapshotDate: date,
        productId: product?.id ?? null,
        productCode: safeProductCode,
        productName: productName || product?.name || '',
        category: String(r.category || product?.category || ''),
        warehouse,
        lotNo: String(r.lotNo || ''),
        expiryDate: String(r.expiryDate || ''),
        currentQty: qty,
        dailyUsage: Number(r.dailyUsage) || 0,
        packUnit: Number(r.packUnit) || 0,
        boxQty: Number(r.boxQty) || 0,
        pieceQty: Number(r.pieceQty) || 0,
        unit: String(r.unit || product?.unit || ''),
        unitPrice: price,
        stockAmount: Number(r.stockAmount) || qty * price,
        safetyStock: Number(r.safetyStock) || 0,
        inboundDate: String(r.inboundDate || ''),
        vendor: String(r.vendor || ''),
        itemCode: String(r.itemCode || rawCode || product?.productCode || ''),
        itemType: String(r.itemType || ''),
        spec: String(r.spec || product?.spec || ''),
        remark: String(r.remark || ''),
        createdBy,
      });
    }
    if (data.length === 0) {
      return NextResponse.json({ success: false, error: '저장할 스냅샷 내역이 없습니다.' }, { status: 400 });
    }

    await prisma.$transaction([
      prisma.inventorySnapshot.deleteMany({ where: { snapshotDate: date } }),
      prisma.inventorySnapshot.createMany({ data, skipDuplicates: true }),
    ]);
    invalidateEstimatedUsageCache();

    await prisma.systemLog
      .create({
        data: {
          logDate: new Date().toISOString(),
          userId: Number(me.id) || undefined,
          loginId: String(me.loginId || ''),
          userName: String(me.name || ''),
          action: '재고스냅샷저장',
          menuId: 'inv-lookup',
          menuName: '재고조회',
          detail: `${me.name || me.loginId} ${date} 재고 스냅샷 ${data.length}건 저장`,
        },
      })
      .catch(() => {});

    return NextResponse.json({ success: true, count: data.length, data: { date } });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '스냅샷 저장 실패' },
      { status: 500 }
    );
  }
}

// PUT /api/inventory/snapshot — 과거 스냅샷 행 수정
// body: { updates: [{ id, currentQty?, unitPrice?, stockAmount?, warehouse?, expiryDate?, safetyStock?, dailyUsage?, packUnit?, boxQty?, pieceQty?, inboundDate?, vendor? }] }
export async function PUT(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'inventory', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const updates = body.updates as any[];
    if (!Array.isArray(updates) || updates.length === 0) {
      return NextResponse.json({ success: false, error: '저장할 변경 내역이 없습니다.' }, { status: 400 });
    }
    const results = await prisma.$transaction(
      updates.map((u) => {
        const d: any = {};
        if (u.currentQty !== undefined) d.currentQty = Number(u.currentQty);
        if (u.unitPrice !== undefined) d.unitPrice = Number(u.unitPrice);
        if (u.stockAmount !== undefined) {
          d.stockAmount = Number(u.stockAmount);
        } else if (u.currentQty !== undefined && u.unitPrice !== undefined) {
          d.stockAmount = Number(u.currentQty) * Number(u.unitPrice);
        }
        if (u.warehouse !== undefined) d.warehouse = String(u.warehouse);
        if (u.expiryDate !== undefined) d.expiryDate = String(u.expiryDate);
        if (u.safetyStock !== undefined) d.safetyStock = Number(u.safetyStock);
        if (u.dailyUsage !== undefined) d.dailyUsage = Number(u.dailyUsage);
        if (u.packUnit !== undefined) d.packUnit = Number(u.packUnit);
        if (u.boxQty !== undefined) d.boxQty = Number(u.boxQty);
        if (u.pieceQty !== undefined) d.pieceQty = Number(u.pieceQty);
        if (u.inboundDate !== undefined) d.inboundDate = String(u.inboundDate);
        if (u.vendor !== undefined) d.vendor = String(u.vendor);
        return prisma.inventorySnapshot.update({ where: { id: Number(u.id) }, data: d });
      })
    );
    invalidateEstimatedUsageCache();
    return NextResponse.json({ success: true, count: results.length });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '스냅샷 수정 실패' },
      { status: 500 }
    );
  }
}
