import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import {
  DEFAULT_SUPPLIER_MOQ_CONFIG,
  type SupplierMoqConfig,
  type SupplierMoqRule,
} from '@/lib/gfs/supplierMoq';

const CONFIG_KEY = 'supplier_moq_config';

function sanitizeConfig(raw: any): SupplierMoqConfig {
  const rules: Record<string, SupplierMoqRule> = {};
  if (raw?.rules && typeof raw.rules === 'object') {
    for (const [keyRaw, valRaw] of Object.entries(raw.rules)) {
      const key = String(keyRaw || '').trim();
      if (!key || !valRaw || typeof valRaw !== 'object') continue;
      const v = valRaw as any;
      const minBoxes = Number(v.minBoxes);
      const maxBoxes = Number(v.maxBoxes);
      const minAmount = Number(v.minAmount);
      const note = String(v.note || '').trim().slice(0, 80);

      const cleaned: SupplierMoqRule = {};
      if (Number.isFinite(minBoxes) && minBoxes > 0) cleaned.minBoxes = Math.round(minBoxes);
      if (Number.isFinite(maxBoxes) && maxBoxes > 0) cleaned.maxBoxes = Math.round(maxBoxes);
      if (Number.isFinite(minAmount) && minAmount > 0) cleaned.minAmount = Math.round(minAmount);
      if (note) cleaned.note = note;

      if (cleaned.minBoxes || cleaned.maxBoxes || cleaned.minAmount) {
        rules[key] = cleaned;
      }
    }
  }
  return { rules };
}

export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const snap = await prisma.dashboardSnapshot.findUnique({
      where: { key: CONFIG_KEY },
    });
    const config = snap?.payload ? sanitizeConfig(snap.payload) : DEFAULT_SUPPLIER_MOQ_CONFIG;
    return NextResponse.json({ success: true, data: config });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '거래처 최소물량 설정 조회 실패' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const config = sanitizeConfig(body);
    await prisma.dashboardSnapshot.upsert({
      where: { key: CONFIG_KEY },
      create: {
        key: CONFIG_KEY,
        payload: config as any,
        asOf: kstToday(),
      },
      update: {
        payload: config as any,
        asOf: kstToday(),
      },
    });
    return NextResponse.json({ success: true, data: config });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '거래처 최소물량 설정 저장 실패' },
      { status: 500 }
    );
  }
}
