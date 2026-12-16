import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/apiAuth';
import {
  getMonthlyClosingReport,
  saveMonthlyClosingOverrides,
  type MonthlyClosingOverrides,
} from '@/lib/gfs/monthlyClosingService';

export const dynamic = 'force-dynamic';

// GET /api/inventory/monthly-closing?month=YYYY-MM
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const month = searchParams.get('month');
    const data = await getMonthlyClosingReport(month);
    return NextResponse.json({ success: true, data });
  } catch (err: any) {
    console.error('[GET /api/inventory/monthly-closing] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '월말 기말재고 보고서 조회 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

// POST /api/inventory/monthly-closing  (확정/보정값 저장 또는 초기화)
export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const month = String(body?.month || '').trim();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ success: false, error: '유효한 월(YYYY-MM)을 선택하세요.' }, { status: 400 });
    }
    const overrides: MonthlyClosingOverrides = body?.reset ? {} : (body?.overrides || {});
    const updatedBy = auth.user?.name || auth.user?.loginId || 'admin';
    const data = await saveMonthlyClosingOverrides(month, overrides, updatedBy);
    return NextResponse.json({ success: true, data });
  } catch (err: any) {
    console.error('[POST /api/inventory/monthly-closing] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '월말 기말재고 보고서 저장 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
