import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import type { PrepaidPaymentItem, PrepaidPaymentSheetData } from '@/lib/gfs/prepaidPaymentRequestPrint';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KEY_PREFIX = 'prepaid-payment-req::';

function isValidMonth(m: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

function defaultMonth(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 7);
}

function sanitizeItems(raw: unknown): PrepaidPaymentItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry, idx) => {
      const o = (entry || {}) as Record<string, unknown>;
      const dailyQty: Record<string, number> = {};
      if (o.dailyQty && typeof o.dailyQty === 'object') {
        for (const [k, v] of Object.entries(o.dailyQty as Record<string, unknown>)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) dailyQty[k] = n;
          }
        }
      }
      return {
        id: String(o.id || `row-${idx + 1}`),
        vendorName: String(o.vendorName || '').trim(),
        productName: String(o.productName || '').trim(),
        unitPrice: Math.max(0, Math.round(Number(o.unitPrice) || 0)),
        taxType: (o.taxType === 'free' ? 'free' : 'tax') as 'tax' | 'free',
        dailyQty,
        remark: String(o.remark || '').trim(),
      };
    });
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  const monthParam = String(req.nextUrl.searchParams.get('month') || defaultMonth()).trim();
  const month = isValidMonth(monthParam) ? monthParam : defaultMonth();
  const key = `${KEY_PREFIX}${month}`;

  try {
    const [row, allRows] = await Promise.all([
      prisma.dashboardSnapshot.findUnique({ where: { key } }),
      prisma.dashboardSnapshot.findMany({
        where: { key: { startsWith: KEY_PREFIX } },
        select: { key: true, updatedAt: true },
        orderBy: { key: 'desc' },
      }),
    ]);

    const saved = (row?.payload || null) as Partial<PrepaidPaymentSheetData> | null;
    const sheet: PrepaidPaymentSheetData = {
      month,
      dates: Array.isArray(saved?.dates)
        ? saved!.dates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
        : [],
      approvalLabels:
        Array.isArray(saved?.approvalLabels) && saved!.approvalLabels.length === 2
          ? [String(saved!.approvalLabels[0] || '결재'), String(saved!.approvalLabels[1] || '결재')]
          : ['담당', '대표이사'],
      items: sanitizeItems(saved?.items),
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : undefined,
    };

    const months = allRows.map((r) => r.key.slice(KEY_PREFIX.length)).filter(isValidMonth);

    return NextResponse.json({
      success: true,
      data: sheet,
      months: months.includes(month) ? months : [month, ...months],
    });
  } catch (err) {
    console.error('[prepaid-payment-requests GET]', err);
    return NextResponse.json({ success: false, error: '선지급 요청서 조회 실패' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = (await req.json()) as Partial<PrepaidPaymentSheetData>;
    const month = String(body.month || '').trim();
    if (!isValidMonth(month)) {
      return NextResponse.json({ success: false, error: '유효한 연월(YYYY-MM)이 필요합니다.' }, { status: 400 });
    }

    const dates = Array.isArray(body.dates)
      ? [...new Set(body.dates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
      : [];

    const approvalLabels: [string, string] =
      Array.isArray(body.approvalLabels) && body.approvalLabels.length === 2
        ? [String(body.approvalLabels[0] || '담당').trim() || '담당', String(body.approvalLabels[1] || '대표이사').trim() || '대표이사']
        : ['담당', '대표이사'];

    const items = sanitizeItems(body.items);

    const payload: PrepaidPaymentSheetData = {
      month,
      dates,
      approvalLabels,
      items,
    };

    const key = `${KEY_PREFIX}${month}`;
    const saved = await prisma.dashboardSnapshot.upsert({
      where: { key },
      update: { payload: payload as unknown as object, asOf: `${month}-01` },
      create: { key, payload: payload as unknown as object, asOf: `${month}-01` },
    });

    const grandTotal = items.reduce((sum, it) => {
      const q = Object.values(it.dailyQty).reduce((a, b) => a + b, 0);
      const supply = Math.round(q * it.unitPrice);
      const vat = it.taxType === 'tax' ? Math.round(supply * 0.1) : 0;
      return sum + supply + vat;
    }, 0);

    await prisma.systemLog.create({
      data: {
        logDate: new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
        loginId: String(auth.user.loginId || 'admin'),
        userName: String(auth.user.name || '사용자'),
        action: '데이터변경',
        menuId: 'inv-prepaid-vendor-stock',
        menuName: '거래처 선지급 요청서',
        detail: `${month} 선지급 요청서 저장 (${items.length}품목 · ${dates.length}일자 · VAT포함 ${grandTotal.toLocaleString()}원)`,
      },
    });

    return NextResponse.json({
      success: true,
      data: { ...payload, updatedAt: saved.updatedAt.toISOString() },
    });
  } catch (err) {
    console.error('[prepaid-payment-requests POST]', err);
    return NextResponse.json({ success: false, error: '선지급 요청서 저장 실패' }, { status: 500 });
  }
}
