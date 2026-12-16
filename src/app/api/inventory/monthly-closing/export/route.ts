import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/apiAuth';
import { getMonthlyClosingReport } from '@/lib/gfs/monthlyClosingService';
import { buildMonthlyClosingXlsxBuffer } from '@/lib/gfs/monthlyClosingXlsxBuilder';

export const dynamic = 'force-dynamic';

// GET /api/inventory/monthly-closing/export?month=YYYY-MM
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const month = searchParams.get('month');
    const data = await getMonthlyClosingReport(month);
    const xlsxBuf = buildMonthlyClosingXlsxBuffer(data);

    const filename = `${data.year}년_${data.monthNum}월_기말재고_사용률_보고서.xlsx`;
    const encodedFilename = encodeURIComponent(filename);

    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="monthly_closing_report_${data.month}.xlsx"; filename*=UTF-8''${encodedFilename}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.error('[GET /api/inventory/monthly-closing/export] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '월말 보고서 엑셀 생성 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
