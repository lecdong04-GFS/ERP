import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import {
  DEFAULT_SPLIT_DELIVERY_CONFIG,
  DEFAULT_WAREHOUSE_CAPS,
  type SplitDeliveryConfig,
} from '@/lib/gfs/splitDelivery';

const CONFIG_KEY = 'split_delivery_config';

function sanitizeConfig(raw: any): SplitDeliveryConfig {
  const enabled = typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_SPLIT_DELIVERY_CONFIG.enabled;
  const cold = Number(raw?.warehouseCaps?.cold);
  const frozen = Number(raw?.warehouseCaps?.frozen);
  const ambient = Number(raw?.warehouseCaps?.ambient);

  const itemCaps: Record<number, number> = {};
  if (raw?.itemCaps && typeof raw.itemCaps === 'object') {
    for (const [k, v] of Object.entries(raw.itemCaps)) {
      const id = Number(k);
      const val = Math.round(Number(v));
      if (Number.isFinite(id) && id > 0 && Number.isFinite(val) && val > 0) {
        itemCaps[id] = val;
      }
    }
  }

  return {
    enabled,
    warehouseCaps: {
      cold: Number.isFinite(cold) && cold >= 0 ? Math.round(cold) : DEFAULT_WAREHOUSE_CAPS.cold,
      frozen: Number.isFinite(frozen) && frozen >= 0 ? Math.round(frozen) : DEFAULT_WAREHOUSE_CAPS.frozen,
      ambient: Number.isFinite(ambient) && ambient >= 0 ? Math.round(ambient) : DEFAULT_WAREHOUSE_CAPS.ambient,
    },
    itemCaps,
  };
}

export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const snap = await prisma.dashboardSnapshot.findUnique({
      where: { key: CONFIG_KEY },
    });
    const config = snap?.payload ? sanitizeConfig(snap.payload) : DEFAULT_SPLIT_DELIVERY_CONFIG;
    return NextResponse.json({ success: true, data: config });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '분할입고 설정 조회 실패' },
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
      { success: false, error: error.message || '분할입고 설정 저장 실패' },
      { status: 500 }
    );
  }
}
