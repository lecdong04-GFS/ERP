import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { readWorkbookFromFile } from './canonical';
import { strictNormName, canonNormName } from './norm';

export { strictNormName, canonNormName };

export const WAREHOUSE_SHEETS = ['냉장1', '냉장2', '냉동', '상온', '부자재'] as const;
const DELETE_MARK = /삭제|이관|불용/;
const EXCLUDE_FILE = '일일 재고조사표 새 양식(10월 5일).xlsx';

function num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v == null || v === '') return 0;
  const n = parseFloat(String(v).replace(/,/g, '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export interface EstimatedUsageEntry {
  warehouse: string;
  canonKey: string;
  productName: string;
  packUnit: number;
  estDailyUsage: number; // 현재고(봉/낱개/롤) 기준 일추정소모량
  estDailyBox: number; // 박스 기준 일추정소모량 (estDailyUsage / packUnit)
  sampleCount: number; // 소진(감소) 관측 구간 수
  observedDays: number; // 재고 관측일 수
  noDecreaseObserved?: boolean; // 재고 감소(소진) 흔적 0회
  isFrozenStock?: boolean; // 재고 수량이 변동 없이 동일하게 멈춰있는 동결 재고
}

export interface EstimatedUsageResult {
  byWhAndKey: Record<string, EstimatedUsageEntry>; // `${warehouse}|${canonKey}`
  byKeyOnly: Record<string, EstimatedUsageEntry>; // `${canonKey}` (단일 창고 또는 냉장1↔냉장2 이동 폴백용)
  fileCount: number;
  dateRange: [string, string];
}

let cachedResult: EstimatedUsageResult | null = null;
let cachedAt = 0;

function collectStocktakeFiles(): Array<{ date: string; filePath: string }> {
  const base = path.join(process.cwd(), '26년도');
  const out: Array<{ date: string; filePath: string }> = [];
  for (const [mdir, mnum] of [
    ['10월', '10'],
    ['11월', '11'],
  ] as const) {
    const dir = path.join(base, mdir);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.xlsx') || f.startsWith('~$')) continue;
      const fn = f.normalize('NFC');
      if (fn === EXCLUDE_FILE) continue;
      const m = /(\d{1,2})일/.exec(fn);
      if (!m) continue;
      const day = m[1].padStart(2, '0');
      out.push({ date: `2026-${mnum}-${day}`, filePath: path.join(dir, f) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

function daysBetween(d1: string, d2: string): number {
  const t1 = new Date(`${d1}T00:00:00Z`).getTime();
  const t2 = new Date(`${d2}T00:00:00Z`).getTime();
  return Math.round((t2 - t1) / 86400000);
}

function computeTrimmedRate(pts: Array<{ date: string; qty: number }>): { rate: number; count: number } {
  const rates: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const days = daysBetween(p1.date, p2.date);
    if (days <= 0 || days > 7) continue;
    if (p1.qty > p2.qty && p1.qty > 0) {
      rates.push((p1.qty - p2.qty) / days);
    }
  }
  if (rates.length === 0) return { rate: 0, count: 0 };
  rates.sort((a, b) => a - b);
  const sampleCount = rates.length;
  let trimmed = rates;
  if (rates.length >= 5) {
    trimmed = rates.slice(1, -1);
  } else if (rates.length >= 3) {
    const med = rates[Math.floor(rates.length / 2)];
    if (med > 0 && rates[rates.length - 1] > med * 2.5) {
      trimmed = rates.slice(0, -1);
    }
  }
  const avg = trimmed.reduce((s, v) => s + v, 0) / trimmed.length;
  const rounded = avg >= 10 ? Math.round(avg * 10) / 10 : Math.round(avg * 100) / 100;
  return { rate: rounded, count: sampleCount };
}

export function getEstimatedDailyUsage(forceRefresh = false): EstimatedUsageResult {
  if (!forceRefresh && cachedResult && Date.now() - cachedAt < 5 * 60 * 1000) {
    return cachedResult;
  }

  const files = collectStocktakeFiles();
  const series = new Map<string, Array<{ date: string; qty: number }>>();
  const meta = new Map<string, { warehouse: string; canonKey: string; productName: string; packUnit: number }>();

  for (const { date, filePath } of files) {
    let wb: XLSX.WorkBook;
    try {
      wb = readWorkbookFromFile(filePath);
    } catch {
      continue;
    }
    const sheetByNorm = new Map<string, string>();
    for (const sn of wb.SheetNames) sheetByNorm.set(sn.normalize('NFC'), sn);

    for (const wh of WAREHOUSE_SHEETS) {
      const realSn = sheetByNorm.get(wh);
      const ws = realSn ? wb.Sheets[realSn] : undefined;
      if (!ws) continue;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
      const dayItems = new Map<string, number>();

      for (let r = 4; r < rows.length; r++) {
        const row = (rows[r] || []) as unknown[];
        const rawName = String(row[3] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
        if (!rawName || rawName === '제품명') continue;
        const note = String(row[6] ?? '').normalize('NFC');
        if (DELETE_MARK.test(note) || DELETE_MARK.test(rawName)) continue;

        const ck = canonNormName(rawName);
        if (!ck) continue;

        const box = num(row[7]);
        const piece = num(row[8]);
        const pack = num(row[10]) > 0 ? num(row[10]) : 1;
        const cur = row[9] != null && String(row[9]).trim() !== '' ? num(row[9]) : box * pack + piece;

        dayItems.set(ck, (dayItems.get(ck) || 0) + cur);
        const mk = `${wh}|${ck}`;
        const prevMeta = meta.get(mk);
        if (!prevMeta || (prevMeta.packUnit <= 1 && pack > 1)) {
          meta.set(mk, { warehouse: wh, canonKey: ck, productName: rawName, packUnit: pack });
        } else {
          // 최신 일자 품명 유지
          prevMeta.productName = rawName;
          if (pack > 0) prevMeta.packUnit = pack;
        }
      }

      // 부자재는 주 2회(일·화) 실사하므로 전체 수량이 0인 비실사일은 시계열에서 제외 (허위 급감 방지)
      if (wh === '부자재') {
        let totalSubQty = 0;
        dayItems.forEach((v) => {
          totalSubQty += v;
        });
        if (totalSubQty === 0) continue;
      }

      dayItems.forEach((qty, ck) => {
        const mk = `${wh}|${ck}`;
        if (!series.has(mk)) series.set(mk, []);
        series.get(mk)!.push({ date, qty });
      });
    }
  }

  const byWhAndKey: Record<string, EstimatedUsageEntry> = {};
  const byKeyCounts = new Map<string, string[]>();

  series.forEach((pts, mk) => {
    const m = meta.get(mk);
    if (!m) return;
    const { rate, count } = computeTrimmedRate(pts);
    const pack = m.packUnit > 0 ? m.packUnit : 1;
    const qtys = pts.map((p) => p.qty);
    const minQ = Math.min(...qtys);
    const maxQ = Math.max(...qtys);
    const noDecrease = pts.length >= 3 && count === 0;
    const isFrozen = pts.length >= 3 && minQ === maxQ && maxQ > 0;

    const entry: EstimatedUsageEntry = {
      warehouse: m.warehouse,
      canonKey: m.canonKey,
      productName: m.productName,
      packUnit: pack,
      estDailyUsage: rate,
      estDailyBox: rate > 0 ? Math.round((rate / pack) * 100) / 100 : 0,
      sampleCount: count,
      observedDays: pts.length,
      noDecreaseObserved: noDecrease,
      isFrozenStock: isFrozen,
    };
    byWhAndKey[mk] = entry;
    if (!byKeyCounts.has(m.canonKey)) byKeyCounts.set(m.canonKey, []);
    byKeyCounts.get(m.canonKey)!.push(mk);
  });

  // 단일 창고에만 존재하거나 냉장1↔냉장2 이동 품목을 위한 canonKey 폴백 맵
  // (단, 상온 핫도그번 vs 냉동 핫도그번처럼 서로 다른 두 창고에서 둘 다 활성 소진 중인 품목은 창고별 키만 사용)
  const byKeyOnly: Record<string, EstimatedUsageEntry> = {};
  byKeyCounts.forEach((mks, ck) => {
    if (mks.length === 1) {
      byKeyOnly[ck] = byWhAndKey[mks[0]];
      return;
    }
    const activeEntries = mks.map((k) => byWhAndKey[k]).filter((e) => e && e.estDailyUsage > 0);
    if (activeEntries.length === 1) {
      byKeyOnly[ck] = activeEntries[0];
    } else if (activeEntries.length === 0 && mks.length > 0) {
      byKeyOnly[ck] = byWhAndKey[mks[0]];
    }
  });

  cachedResult = {
    byWhAndKey,
    byKeyOnly,
    fileCount: files.length,
    dateRange: files.length > 0 ? [files[0].date, files[files.length - 1].date] : ['', ''],
  };
  cachedAt = Date.now();
  return cachedResult;
}

let dbCachedResult: EstimatedUsageResult | null = null;
let dbCachedAt = 0;

const ROLLING_CACHE_TTL_MS = 5 * 60 * 1000;
const globalForEstCache = globalThis as unknown as {
  gfsRollingUsageCache?: Map<string, { result: EstimatedUsageResult; cachedAt: number }>;
};

function getRollingCache() {
  if (!globalForEstCache.gfsRollingUsageCache) {
    globalForEstCache.gfsRollingUsageCache = new Map();
  }
  return globalForEstCache.gfsRollingUsageCache;
}

export function invalidateEstimatedUsageCache(): void {
  dbCachedResult = null;
  dbCachedAt = 0;
  getRollingCache().clear();
}

/**
 * 로컬 엑셀 파일(26년도) 우선 계산 + 서버리스(Vercel) 환경이거나 신규 스냅샷이 DB에 추가된 경우
 * InventorySnapshot 테이블로부터 동일 알고리즘으로 추정 일사용량을 산출
 */
export async function getEstimatedDailyUsageWithDb(prisma: any, forceRefresh = false): Promise<EstimatedUsageResult> {
  if (!forceRefresh && dbCachedResult && Date.now() - dbCachedAt < 5 * 60 * 1000) {
    return dbCachedResult;
  }
  if (!forceRefresh && cachedResult && cachedResult.fileCount > 0 && Date.now() - cachedAt < 5 * 60 * 1000) {
    return cachedResult;
  }
  const localRes = getEstimatedDailyUsage(forceRefresh);
  try {
    const cutoff14 = new Date(Date.now() + 9 * 3600 * 1000 - 14 * 86400 * 1000)
      .toISOString()
      .slice(0, 10);
    const dbRows: Array<{
      snapshotDate: string;
      warehouse: string;
      productName: string;
      currentQty: number;
      packUnit: number;
    }> = await prisma.inventorySnapshot.findMany({
      where: { snapshotDate: { gte: cutoff14 } },
      select: {
        snapshotDate: true,
        warehouse: true,
        productName: true,
        currentQty: true,
        packUnit: true,
      },
      orderBy: [{ snapshotDate: 'asc' }, { id: 'asc' }],
    });
    if (!dbRows || dbRows.length === 0) {
      return localRes;
    }
    const dates = Array.from(new Set(dbRows.map((r) => r.snapshotDate))).sort();
    // 로컬 파일에 이미 모든 날짜가 있으면 localRes 그대로 반환
    if (localRes.fileCount >= dates.length && localRes.fileCount > 0) {
      return localRes;
    }

    const series = new Map<string, Array<{ date: string; qty: number }>>();
    const meta = new Map<string, { warehouse: string; canonKey: string; productName: string; packUnit: number }>();

    // 날짜별·창고별 그룹핑
    const byDateWh = new Map<string, Map<string, number>>();
    for (const r of dbRows) {
      const wh = r.warehouse;
      if (!WAREHOUSE_SHEETS.includes(wh as any)) continue;
      const ck = canonNormName(r.productName);
      if (!ck) continue;
      const dKey = `${r.snapshotDate}|${wh}`;
      if (!byDateWh.has(dKey)) byDateWh.set(dKey, new Map());
      const m = byDateWh.get(dKey)!;
      m.set(ck, (m.get(ck) || 0) + (Number(r.currentQty) || 0));

      const mk = `${wh}|${ck}`;
      const pack = Number(r.packUnit) > 0 ? Number(r.packUnit) : 1;
      const prevMeta = meta.get(mk);
      if (!prevMeta || (prevMeta.packUnit <= 1 && pack > 1)) {
        meta.set(mk, { warehouse: wh, canonKey: ck, productName: r.productName, packUnit: pack });
      } else {
        prevMeta.productName = r.productName;
        if (pack > 0) prevMeta.packUnit = pack;
      }
    }

    let prevSubSignature = '';
    for (const date of dates) {
      for (const wh of WAREHOUSE_SHEETS) {
        const dayItems = byDateWh.get(`${date}|${wh}`);
        if (!dayItems || dayItems.size === 0) continue;
        if (wh === '부자재') {
          let totalSub = 0;
          const sigParts: string[] = [];
          dayItems.forEach((v, k) => {
            totalSub += v;
            sigParts.push(`${k}:${v}`);
          });
          if (totalSub === 0) continue;
          const sig = sigParts.sort().join('|');
          // 비실사일 이월분(직전 실사일과 모든 부자재 수량이 100% 동일)은 시계열에서 제외
          if (sig === prevSubSignature) continue;
          prevSubSignature = sig;
        }
        dayItems.forEach((qty, ck) => {
          const mk = `${wh}|${ck}`;
          if (!series.has(mk)) series.set(mk, []);
          series.get(mk)!.push({ date, qty });
        });
      }
    }

    const byWhAndKey: Record<string, EstimatedUsageEntry> = {};
    const byKeyCounts = new Map<string, string[]>();
    series.forEach((pts, mk) => {
      const m = meta.get(mk);
      if (!m) return;
      const { rate, count } = computeTrimmedRate(pts);
      const pack = m.packUnit > 0 ? m.packUnit : 1;
      const qtys = pts.map((p) => p.qty);
      const minQ = Math.min(...qtys);
      const maxQ = Math.max(...qtys);
      const noDecrease = pts.length >= 3 && count === 0;
      const isFrozen = pts.length >= 3 && minQ === maxQ && maxQ > 0;

      const entry: EstimatedUsageEntry = {
        warehouse: m.warehouse,
        canonKey: m.canonKey,
        productName: m.productName,
        packUnit: pack,
        estDailyUsage: rate,
        estDailyBox: rate > 0 ? Math.round((rate / pack) * 100) / 100 : 0,
        sampleCount: count,
        observedDays: pts.length,
        noDecreaseObserved: noDecrease,
        isFrozenStock: isFrozen,
      };
      byWhAndKey[mk] = entry;
      if (!byKeyCounts.has(m.canonKey)) byKeyCounts.set(m.canonKey, []);
      byKeyCounts.get(m.canonKey)!.push(mk);
    });

    const byKeyOnly: Record<string, EstimatedUsageEntry> = {};
    byKeyCounts.forEach((mks, ck) => {
      if (mks.length === 1) {
        byKeyOnly[ck] = byWhAndKey[mks[0]];
        return;
      }
      const activeEntries = mks.map((k) => byWhAndKey[k]).filter((e) => e && e.estDailyUsage > 0);
      if (activeEntries.length === 1) {
        byKeyOnly[ck] = activeEntries[0];
      } else if (activeEntries.length === 0 && mks.length > 0) {
        byKeyOnly[ck] = byWhAndKey[mks[0]];
      }
    });

    cachedResult = {
      byWhAndKey,
      byKeyOnly,
      fileCount: dates.length,
      dateRange: dates.length > 0 ? [dates[0], dates[dates.length - 1]] : ['', ''],
    };
    cachedAt = Date.now();
    dbCachedResult = cachedResult;
    dbCachedAt = cachedAt;
    return cachedResult;
  } catch {
    return localRes;
  }
}

/**
 * 최근 지정 일수(기본 20일 이동평균) 기준 실사용 평균 산출
 * targetDate 기준 이전 windowDays 이내의 스냅샷 데이터를 추출하여 일평균 소진량을 계산
 */
export async function getRollingUsageWindowWithDb(
  prisma: any,
  targetDate?: string,
  windowDays = 14,
  forceRefresh = false,
): Promise<EstimatedUsageResult> {
  try {
    let curTarget = targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : '';
    if (!curTarget) {
      const latestRow = await prisma.inventorySnapshot.findFirst({
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      });
      if (!latestRow?.snapshotDate) {
        return { byWhAndKey: {}, byKeyOnly: {}, fileCount: 0, dateRange: ['', ''] };
      }
      curTarget = latestRow.snapshotDate;
    }

    const cacheKey = `${curTarget}|${windowDays}`;
    const rollingCache = getRollingCache();
    if (!forceRefresh) {
      const hit = rollingCache.get(cacheKey);
      if (hit && Date.now() - hit.cachedAt < ROLLING_CACHE_TTL_MS) {
        return hit.result;
      }
    }

    const tDateObj = new Date(curTarget + 'T00:00:00Z');
    const minWindowDate = new Date(tDateObj.getTime() - (windowDays + 1) * 86400 * 1000)
      .toISOString()
      .slice(0, 10);

    const dbRows: Array<{
      snapshotDate: string;
      warehouse: string;
      productName: string;
      currentQty: number;
      packUnit: number;
    }> = await prisma.inventorySnapshot.findMany({
      where: { snapshotDate: { gte: minWindowDate, lte: curTarget } },
      select: {
        snapshotDate: true,
        warehouse: true,
        productName: true,
        currentQty: true,
        packUnit: true,
      },
      orderBy: [{ snapshotDate: 'asc' }, { id: 'asc' }],
    });

    const dateSet = new Set<string>();
    for (const r of dbRows) dateSet.add(r.snapshotDate);
    const windowDates = Array.from(dateSet).sort();

    if (windowDates.length < 2) {
      const emptyRes: EstimatedUsageResult = {
        byWhAndKey: {},
        byKeyOnly: {},
        fileCount: windowDates.length,
        dateRange: [curTarget, curTarget],
      };
      rollingCache.set(cacheKey, { result: emptyRes, cachedAt: Date.now() });
      return emptyRes;
    }

    const series = new Map<string, Array<{ date: string; qty: number }>>();
    const meta = new Map<string, { warehouse: string; canonKey: string; productName: string; packUnit: number }>();

    for (const r of dbRows) {
      const wh = r.warehouse || '상온';
      const ck = canonNormName(r.productName);
      if (!ck) continue;
      const mk = `${wh}|${ck}`;
      const pack = Number(r.packUnit) > 0 ? Number(r.packUnit) : 1;
      if (!meta.has(mk) || (meta.get(mk)!.packUnit <= 1 && pack > 1)) {
        meta.set(mk, { warehouse: wh, canonKey: ck, productName: r.productName, packUnit: pack });
      }
      if (!series.has(mk)) series.set(mk, []);
      series.get(mk)!.push({ date: r.snapshotDate, qty: Number(r.currentQty) || 0 });
    }

    const byWhAndKey: Record<string, EstimatedUsageEntry> = {};
    const byKeyCounts = new Map<string, string[]>();

    series.forEach((pts, mk) => {
      const m = meta.get(mk);
      if (!m) return;
      const pack = m.packUnit > 0 ? m.packUnit : 1;
      const drops: number[] = [];

      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const d = daysBetween(p1.date, p2.date);
        if (d <= 0 || d > 7) continue;

        // 1. 임시 0 누락 또는 급감 후 원상복구(바운스백) 제외 (현장 실사 누락 후 다음날 복구 등)
        if (i + 2 < pts.length) {
          const p3 = pts[i + 2];
          if (p2.qty < p1.qty * 0.3 && p3.qty >= p1.qty * 0.7) {
            continue;
          }
        }

        // 2. 대단위 입수량(pack >= 50) 품목에서 낱개 -> 박스단위 표기 혼동에 따른 가짜 급감(예: 1500 -> 2.5) 제외
        if (pack >= 50 && p1.qty >= 50 && p2.qty <= 10 && p2.qty > 0) {
          continue;
        }

        if (p1.qty > p2.qty && p1.qty > 0) {
          drops.push((p1.qty - p2.qty) / d);
        }
      }

      if (drops.length === 0) return;

      // 이상치 정밀 트림 (극단적 점프값 제거)
      drops.sort((a, b) => a - b);
      let trimmed = drops;
      if (drops.length >= 5) {
        trimmed = drops.slice(1, -1);
      } else if (drops.length >= 3) {
        const med = drops[Math.floor(drops.length / 2)];
        if (med > 0 && drops[drops.length - 1] > med * 2.5) {
          trimmed = drops.slice(0, -1);
        }
      }

      const avg = trimmed.reduce((s, v) => s + v, 0) / trimmed.length;
      const rounded = avg >= 10 ? Math.round(avg * 10) / 10 : Math.round(avg * 100) / 100;

      const entry: EstimatedUsageEntry = {
        warehouse: m.warehouse,
        canonKey: m.canonKey,
        productName: m.productName,
        packUnit: pack,
        estDailyUsage: rounded,
        estDailyBox: rounded > 0 ? Math.round((rounded / pack) * 100) / 100 : 0,
        sampleCount: trimmed.length,
        observedDays: pts.length,
      };
      byWhAndKey[mk] = entry;
      if (!byKeyCounts.has(m.canonKey)) byKeyCounts.set(m.canonKey, []);
      byKeyCounts.get(m.canonKey)!.push(mk);
    });

    const byKeyOnly: Record<string, EstimatedUsageEntry> = {};
    byKeyCounts.forEach((mks, ck) => {
      if (mks.length === 1) {
        byKeyOnly[ck] = byWhAndKey[mks[0]];
      } else {
        const active = mks.map((k) => byWhAndKey[k]).filter((e) => e && e.estDailyUsage > 0);
        if (active.length > 0) byKeyOnly[ck] = active[0];
      }
    });

    const res: EstimatedUsageResult = {
      byWhAndKey,
      byKeyOnly,
      fileCount: windowDates.length,
      dateRange: [windowDates[0], windowDates[windowDates.length - 1]],
    };
    rollingCache.set(cacheKey, { result: res, cachedAt: Date.now() });
    return res;
  } catch {
    return { byWhAndKey: {}, byKeyOnly: {}, fileCount: 0, dateRange: ['', ''] };
  }
}

export const getRollingUsage7DaysWithDb = (prisma: any, targetDate?: string, forceRefresh = false) =>
  getRollingUsageWindowWithDb(prisma, targetDate, 7, forceRefresh);
