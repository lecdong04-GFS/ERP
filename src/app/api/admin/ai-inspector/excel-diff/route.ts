import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { buildOrderSheet } from '@/lib/gfs/orderSheetBuilder';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const norm = (s: string) =>
  String(s || '')
    .replace(/\s+/g, '')
    .replace(/\[.*?\]/g, '')
    .toLowerCase();

export interface ExcelDiffRow {
  productId: number;
  name: string;
  partner: string;
  warehouse: string;
  reasons: string[];
  excel: {
    boxQty: number | null;
    targetOrderDays: number | null;
    currentStock: number | null;
    dailyUsage: number | null;
  };
  erp: {
    boxQty: number;
    targetOrderDays: number;
    currentStock: number;
    dailyUsage: number;
  };
  syncable: {
    boxQty?: number;
    targetOrderDays?: number;
    currentStock?: number;
  };
}

// POST /api/admin/ai-inspector/excel-diff — 엑셀(통합발주서 / 재고조사표) vs ERP 1:1 자동 대조 (읽기 전용)
export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ success: false, error: '엑셀 파일을 첨부해 주세요.' }, { status: 400 });
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buf, { type: 'buffer' });
    const sheets = wb.SheetNames || [];

    const isOrderSheet = sheets.includes('발주시트');
    const stockSheets = ['냉장1', '냉장2', '냉동', '상온'].filter((s) => sheets.includes(s));
    const isStockSurvey = !isOrderSheet && stockSheets.length > 0;

    if (!isOrderSheet && !isStockSurvey) {
      return NextResponse.json(
        {
          success: false,
          error: `지원되지 않는 엑셀 양식입니다. (감지된 시트: ${sheets.slice(0, 6).join(', ')}) — 통합발주서(발주시트) 또는 일일 재고조사표(냉장1/냉장2/냉동/상온)를 올려주세요.`,
        },
        { status: 400 }
      );
    }

    // Load ERP master + live inventory + order sheet usage
    const [allProds, allInvs, orderSheetData] = await Promise.all([
      prisma.product.findMany({
        where: { category: { in: ['원재료', '부자재', '포장재'] } },
        select: {
          id: true,
          productCode: true,
          name: true,
          category: true,
          warehouse: true,
          boxQty: true,
          targetOrderDays: true,
          isUsed: true,
          status: true,
          partner: { select: { name: true } },
        },
      }),
      prisma.inventory.findMany({
        select: { productId: true, currentQty: true },
      }),
      isOrderSheet ? buildOrderSheet({ targetDate: kstToday() }).catch(() => null) : Promise.resolve(null),
    ]);

    const invByProd = new Map<number, number>();
    for (const i of allInvs) {
      invByProd.set(i.productId, (invByProd.get(i.productId) || 0) + (Number(i.currentQty) || 0));
    }

    const usageByProd = new Map<number, number>();
    if (orderSheetData?.rows) {
      for (const r of orderSheetData.rows) {
        if (r.productId) usageByProd.set(r.productId, Number(r.dailyUsage) || 0);
      }
    }

    const byExact = new Map<string, (typeof allProds)[number]>();
    const byNorm = new Map<string, (typeof allProds)[number]>();
    const byCode = new Map<string, (typeof allProds)[number]>();
    for (const p of allProds) {
      const k = p.name.trim();
      if (!byExact.has(k) || p.isUsed) byExact.set(k, p);
      const nk = norm(p.name);
      if (!byNorm.has(nk) || p.isUsed) byNorm.set(nk, p);
      if (p.productCode && (!byCode.has(p.productCode) || p.isUsed)) byCode.set(p.productCode, p);
    }

    const findProduct = (rawName: string, code?: string) => {
      let prod = byExact.get(rawName) || byNorm.get(norm(rawName));
      if (!prod && rawName.includes('허니마스타드')) {
        prod = allProds.find((p) => p.id === 285);
      }
      if (!prod && code) prod = byCode.get(code);
      return prod;
    };

    const diffs: ExcelDiffRow[] = [];
    const unmatched: Array<{ sheet: string; row: number; name: string; excelStock: number }> = [];
    const seenProdIds = new Set<number>();
    let totalRows = 0;
    let matchedRows = 0;
    let exactMatchCount = 0;

    if (isOrderSheet) {
      const ws = wb.Sheets['발주시트'];
      const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');

      for (let r = 2; r <= range.e.r; r++) {
        const cCell = ws[XLSX.utils.encode_cell({ r, c: 2 })]; // C = 품목
        const eCell = ws[XLSX.utils.encode_cell({ r, c: 4 })]; // E = 입수량
        const gCell = ws[XLSX.utils.encode_cell({ r, c: 6 })]; // G = 발주일수
        const hCell = ws[XLSX.utils.encode_cell({ r, c: 7 })]; // H = 일사용량
        const jCell = ws[XLSX.utils.encode_cell({ r, c: 9 })]; // J = 금일재고(봉)

        if (!cCell || typeof cCell.v !== 'string' || typeof eCell?.v !== 'number') continue;
        const rawName = cCell.v.trim();
        if (!rawName || rawName === '품목' || rawName === '품명') continue;

        totalRows++;
        const exBoxQty = Number(eCell.v) || 0;
        const exDays = typeof gCell?.v === 'number' ? Math.round(gCell.v * 100) / 100 : 0;
        const exUsage = typeof hCell?.v === 'number' ? Math.round(hCell.v * 100) / 100 : 0;
        const exStock = typeof jCell?.v === 'number' ? Math.round(jCell.v * 100) / 100 : 0;

        const prod = findProduct(rawName);
        if (!prod) {
          if (exStock > 0 || exUsage > 0) {
            unmatched.push({ sheet: '발주시트', row: r + 1, name: rawName, excelStock: exStock });
          }
          continue;
        }
        if (!prod.isUsed || prod.status !== '정상') continue;
        if (seenProdIds.has(prod.id)) continue;
        seenProdIds.add(prod.id);
        matchedRows++;

        const erpBox = Number(prod.boxQty) || 1;
        const erpDays = Number(prod.targetOrderDays) || 0;
        const erpStock = Math.round((invByProd.get(prod.id) ?? 0) * 100) / 100;
        const erpUsage = Math.round((usageByProd.get(prod.id) ?? 0) * 100) / 100;

        const reasons: string[] = [];
        const syncable: ExcelDiffRow['syncable'] = {};

        if (exBoxQty > 0 && Math.abs(exBoxQty - erpBox) >= 0.01) {
          reasons.push('입수량 차이');
          syncable.boxQty = exBoxQty;
        }
        if (exDays > 0 && Math.abs(exDays - erpDays) >= 0.01) {
          reasons.push('발주일수 차이');
          syncable.targetOrderDays = exDays;
        }
        if (Math.abs(exStock - erpStock) >= 0.01) {
          reasons.push('현재고 차이');
          syncable.currentStock = exStock;
        }
        if (exUsage > 0 && Math.abs(exUsage - erpUsage) / Math.max(exUsage, 1) > 0.25 && Math.abs(exUsage - erpUsage) >= 1) {
          reasons.push('일사용량/BOM 차이');
        }

        if (reasons.length === 0) {
          exactMatchCount++;
        } else {
          diffs.push({
            productId: prod.id,
            name: prod.name,
            partner: prod.partner?.name || '-',
            warehouse: prod.warehouse || '-',
            reasons,
            excel: {
              boxQty: exBoxQty,
              targetOrderDays: exDays,
              currentStock: exStock,
              dailyUsage: exUsage,
            },
            erp: {
              boxQty: erpBox,
              targetOrderDays: erpDays,
              currentStock: erpStock,
              dailyUsage: erpUsage,
            },
            syncable,
          });
        }
      }
    } else {
      // Stock survey workbook (냉장1, 냉장2, 냉동, 상온)
      for (const sname of stockSheets) {
        const ws = wb.Sheets[sname];
        if (!ws || !ws['!ref']) continue;
        const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
        const hdrIdx = rows.findIndex((r) => r.some((c) => String(c).includes('제품명')));
        if (hdrIdx < 0) continue;
        const hdr = rows[hdrIdx].map((c) => String(c).trim());
        const colName = hdr.findIndex((h) => h.includes('제품명'));
        const colQty = hdr.findIndex((h) => h.includes('현재고'));
        const colPack = hdr.findIndex((h) => h.includes('입수량'));
        const colCode = hdr.findIndex((h) => h === 'ID');

        for (let i = hdrIdx + 1; i < rows.length; i++) {
          const r = rows[i];
          const rawName = String(r[colName] || '').trim();
          if (!rawName || rawName === '합계') continue;
          const exStock = Math.round((parseFloat(String(r[colQty] || '0')) || 0) * 100) / 100;
          const exBoxQty = colPack >= 0 ? parseFloat(String(r[colPack] || '0')) || 0 : 0;
          const code = colCode >= 0 ? String(r[colCode] || '').trim() : '';

          totalRows++;
          const prod = findProduct(rawName, code);
          if (!prod) {
            if (exStock > 0) unmatched.push({ sheet: sname, row: i + 1, name: rawName, excelStock: exStock });
            continue;
          }
          if (!prod.isUsed || prod.status !== '정상') continue;
          if (seenProdIds.has(prod.id) && exStock === 0) continue;
          if (seenProdIds.has(prod.id)) continue;
          seenProdIds.add(prod.id);
          matchedRows++;

          const erpBox = Number(prod.boxQty) || 1;
          const erpDays = Number(prod.targetOrderDays) || 0;
          const erpStock = Math.round((invByProd.get(prod.id) ?? 0) * 100) / 100;

          const reasons: string[] = [];
          const syncable: ExcelDiffRow['syncable'] = {};

          if (Math.abs(exStock - erpStock) >= 0.01) {
            reasons.push('현재고 차이');
            syncable.currentStock = exStock;
          }
          if (exBoxQty > 0 && Math.abs(exBoxQty - erpBox) >= 0.01) {
            reasons.push('입수량 차이');
            syncable.boxQty = exBoxQty;
          }

          if (reasons.length === 0) {
            exactMatchCount++;
          } else {
            diffs.push({
              productId: prod.id,
              name: prod.name,
              partner: prod.partner?.name || '-',
              warehouse: prod.warehouse || sname,
              reasons,
              excel: {
                boxQty: exBoxQty || null,
                targetOrderDays: null,
                currentStock: exStock,
                dailyUsage: null,
              },
              erp: {
                boxQty: erpBox,
                targetOrderDays: erpDays,
                currentStock: erpStock,
                dailyUsage: 0,
              },
              syncable,
            });
          }
        }
      }
    }

    // Sort diffs: orderDays / boxQty diffs first, then largest stock diff
    diffs.sort((a, b) => {
      const score = (d: ExcelDiffRow) =>
        (d.reasons.includes('발주일수 차이') ? 1000 : 0) +
        (d.reasons.includes('입수량 차이') ? 500 : 0) +
        Math.abs((d.excel.currentStock ?? 0) - d.erp.currentStock);
      return score(b) - score(a);
    });

    const matchRate = matchedRows > 0 ? Math.round((exactMatchCount / matchedRows) * 1000) / 10 : 100;

    return NextResponse.json({
      success: true,
      fileName: file.name,
      fileType: isOrderSheet ? 'order_sheet' : 'stock_survey',
      fileTypeLabel: isOrderSheet ? '통합발주서 (발주시트)' : '일일 재고조사표',
      totalRows,
      matchedRows,
      exactMatchCount,
      diffCount: diffs.length,
      unmatchedCount: unmatched.length,
      matchRate,
      diffs,
      unmatched: unmatched.slice(0, 30),
    });
  } catch (err: any) {
    console.error('POST /api/admin/ai-inspector/excel-diff error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '엑셀 자동 대조 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

// PATCH /api/admin/ai-inspector/excel-diff — 선택한 차이 항목을 DB에 원클릭 동기화
export async function PATCH(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const updates = Array.isArray(body?.updates) ? body.updates : [];
    const fields = Array.isArray(body?.fields) ? (body.fields as string[]) : ['boxQty', 'targetOrderDays', 'currentStock'];

    if (updates.length === 0) {
      return NextResponse.json({ success: false, error: '반영할 항목을 선택해 주세요.' }, { status: 400 });
    }

    const today = kstToday();
    let updatedProducts = 0;
    let updatedInventories = 0;

    await prisma.$transaction(async (tx) => {
      for (const u of updates) {
        const pid = Number(u.productId);
        if (!pid) continue;

        const prodData: Record<string, any> = {};
        if (fields.includes('boxQty') && typeof u.boxQty === 'number' && u.boxQty > 0) {
          prodData.boxQty = Math.round(u.boxQty);
        }
        if (fields.includes('targetOrderDays') && typeof u.targetOrderDays === 'number' && u.targetOrderDays > 0) {
          prodData.targetOrderDays = Math.round(u.targetOrderDays * 100) / 100;
        }
        if (Object.keys(prodData).length > 0) {
          await tx.product.update({ where: { id: pid }, data: prodData });
          updatedProducts++;
        }

        if (fields.includes('currentStock') && typeof u.currentStock === 'number' && u.currentStock >= 0) {
          const existingInvs = await tx.inventory.findMany({
            where: { productId: pid },
            orderBy: { id: 'asc' },
          });
          if (existingInvs.length > 0) {
            const primary = existingInvs[0];
            await tx.inventory.update({
              where: { id: primary.id },
              data: {
                currentQty: u.currentStock,
                stockAmount: Math.round(u.currentStock * (Number(primary.unitPrice) || 0)),
                remark: `AI 점검관 엑셀 대조 동기화 (${today})`,
              },
            });
            for (const extra of existingInvs.slice(1)) {
              await tx.inventory.update({
                where: { id: extra.id },
                data: { currentQty: 0, stockAmount: 0 },
              });
            }
          } else {
            const prod = await tx.product.findUnique({ where: { id: pid } });
            if (prod) {
              await tx.inventory.create({
                data: {
                  productId: prod.id,
                  productCode: prod.productCode,
                  productName: prod.name,
                  category: prod.category,
                  lotNo: `LOT-${today.replace(/-/g, '')}-${prod.id}`,
                  warehouse: prod.warehouse || '상온',
                  currentQty: u.currentStock,
                  unit: prod.unit || '봉',
                  unitPrice: 0,
                  stockAmount: 0,
                  lastInDate: today,
                  remark: `AI 점검관 엑셀 대조 동기화 (${today})`,
                },
              });
            }
          }
          updatedInventories++;
        }
      }

      await tx.dashboardSnapshot.deleteMany({ where: { key: 'dashboard' } });
    });

    const userName = auth.user?.name || '관리자';
    await prisma.systemLog
      .create({
        data: {
          logDate: today,
          userId: typeof auth.user?.id === 'number' ? auth.user.id : null,
          userName,
          menuName: 'AI 시스템 점검관',
          action: '엑셀대조원클릭동기화',
          detail: `선택 ${updates.length}건 반영 (품목마스터 ${updatedProducts}건 · 현재고 ${updatedInventories}건)`,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      updatedCount: updates.length,
      updatedProducts,
      updatedInventories,
    });
  } catch (err: any) {
    console.error('PATCH /api/admin/ai-inspector/excel-diff error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '동기화 반영 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
