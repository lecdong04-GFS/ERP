import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { normName } from '@/lib/gfs/norm';
import { isDummyBomDetail } from '@/lib/gfs/bomMatch';
import { invalidateLiveUsageCache } from '@/lib/gfs/liveUsage';

export const dynamic = 'force-dynamic';

const SKIP_RAW_KEYWORDS = ['정제수', '불림수', '염수'];

interface ParsedTreeRow {
  level: number;
  code: string;
  name1: string;
  name2: string;
  gyeName: string;
  itemType: string;
  baseQty: number;
  inputQty: number;
  unit: string;
  recipeYield: number;
}

export interface FlattenedBomItem {
  rawCode: string;
  rawName: string;
  rawName2: string;
  unitQty: number;
  unit: string;
  yieldRate: number;
  matchedProductId: number | null;
  matchedProductCode: string;
  matchedProductName: string;
  matchedWarehouse: string;
  matchMethod: 'code' | 'name' | 'fuzzy' | 'unmatched';
}

export interface ParsedRecipeResult {
  fileName: string;
  parentCode: string;
  parentName: string;
  gyeName: string;
  existingParentId: number | null;
  existingParentName: string | null;
  items: FlattenedBomItem[];
  matchedCount: number;
  unmatchedCount: number;
}

function cleanCode(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  return s.replace(/\.0+$/, '');
}

function cleanRawNameForMatch(name: string): string {
  return normName(
    String(name || '')
      .replace(/\(원재료\)|\(원\)|\(부\)|\(스\)|\(소포장\)/g, '')
      .trim()
  );
}

function normalizeUnitAndQty(qty: number, rawUnit: string): { unitQty: number; unit: string } {
  const u = String(rawUnit || '').trim();
  const ul = u.toLowerCase();
  if (ul === 'kg') {
    return { unitQty: Math.round(qty * 1000 * 100) / 100, unit: 'g' };
  }
  if (ul === 'l') {
    return { unitQty: Math.round(qty * 1000 * 100) / 100, unit: 'ml' };
  }
  if (ul === 'g' || ul === 'ml') {
    return { unitQty: Math.round(qty * 100) / 100, unit: ul };
  }
  if (u === '개' || u === '장' || u === '매' || ul === 'ea') {
    return { unitQty: Math.round(qty * 1000) / 1000, unit: '매' };
  }
  return { unitQty: Math.round(qty * 1000) / 1000, unit: u || 'g' };
}

function parseRecipeBuffer(buf: Buffer, fileName: string): {
  parentCode: string;
  parentName: string;
  gyeName: string;
  rawItems: Array<{ rawCode: string; rawName: string; rawName2: string; unitQty: number; unit: string; yieldRate: number }>;
} {
  let wb: XLSX.WorkBook;
  if (/\.csv$/i.test(fileName)) {
    const text = buf.toString('utf8');
    wb = XLSX.read(text, { type: 'string' });
  } else {
    wb = XLSX.read(buf, { type: 'buffer' });
  }

  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('시트를 읽을 수 없습니다.');
  const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  // 헤더 행 탐색 ('품목코드' + '품목명칭')
  let headerIdx = -1;
  let col = {
    level: 0,
    code: -1,
    name1: -1,
    name2: -1,
    gye: -1,
    itemType: -1,
    baseQty: -1,
    inputQty: -1,
    unit: -1,
    recipeYield: -1,
  };

  for (let r = 0; r < Math.min(15, rows.length); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const codeIdx = row.findIndex((c) => String(c ?? '').replace(/\s+/g, '') === '품목코드');
    if (codeIdx >= 0) {
      headerIdx = r;
      col.code = codeIdx;
      row.forEach((c, idx) => {
        const s = String(c ?? '').replace(/\s+/g, '');
        if (/^level$/i.test(s)) col.level = idx;
        else if (s === '품목명칭1' || s === '품목명') col.name1 = idx;
        else if (s === '품목명칭2') col.name2 = idx;
        else if (s === '계명칭') col.gye = idx;
        else if (s === '품목구분') col.itemType = idx;
        else if (s === '생산기준량') col.baseQty = idx;
        else if (s === '투입량') col.inputQty = idx;
        else if (s === '단위') col.unit = idx;
        else if (s === '레시피수율') col.recipeYield = idx;
      });
      break;
    }
  }

  if (headerIdx < 0 || col.code < 0 || col.name1 < 0) {
    throw new Error('레시피 마스터 양식 헤더(품목코드, 품목명칭 1)를 찾을 수 없습니다.');
  }

  // 트리 행 파싱
  const treeRows: ParsedTreeRow[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const code = cleanCode(row[col.code]);
    const name1 = String(row[col.name1] ?? '').trim();
    if (!code && !name1) continue;

    // Level: 숫자 셀 또는 '▶' 화살표 위치로 깊이 판별
    let level = 0;
    for (let c = 1; c < col.code; c++) {
      if (String(row[c] ?? '').includes('▶')) {
        level = c;
        break;
      }
    }
    if (level === 0) {
      const numLv = Number(row[col.level]);
      level = Number.isFinite(numLv) && numLv > 0 ? Math.round(numLv) : 1;
    }

    const baseQty = col.baseQty >= 0 ? Number(row[col.baseQty]) || 0 : 1;
    const inputQty = col.inputQty >= 0 ? Number(row[col.inputQty]) || 0 : 0;
    const rawYield = col.recipeYield >= 0 ? Number(row[col.recipeYield]) || 100 : 100;
    const recipeYield = rawYield >= 1 && rawYield <= 10000 ? rawYield : 100;

    treeRows.push({
      level,
      code,
      name1,
      name2: col.name2 >= 0 ? String(row[col.name2] ?? '').trim() : '',
      gyeName: col.gye >= 0 ? String(row[col.gye] ?? '').trim() : '',
      itemType: col.itemType >= 0 ? String(row[col.itemType] ?? '').trim() : '',
      baseQty,
      inputQty,
      unit: col.unit >= 0 ? String(row[col.unit] ?? '').trim() : '',
      recipeYield,
    });
  }

  const root = treeRows.find((r) => r.itemType === '완성품') || treeRows[0];
  if (!root) throw new Error('완성품(Level 1) 행을 찾을 수 없습니다.');

  // 다단계 평탄화 (완성품 1개당 원재료/부자재 소요량 계산)
  const stack: Array<{ level: number; batches: number; effectiveQty: number; unit: string }> = [
    { level: root.level, batches: 1, effectiveQty: 1, unit: 'ea' },
  ];

  const aggMap = new Map<
    string,
    { rawCode: string; rawName: string; rawName2: string; unitQty: number; unit: string; yieldRate: number }
  >();

  for (const node of treeRows) {
    if (node === root) continue;
    while (stack.length > 1 && stack[stack.length - 1].level >= node.level) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];

    const isPackageWrapper =
      node.itemType === '원재료' &&
      isDummyBomDetail(node.unit, node.inputQty) &&
      parent.level > root.level;

    let effectiveQty = 0;
    let effectiveUnit = node.unit;

    if (isPackageWrapper) {
      effectiveQty = parent.effectiveQty;
      effectiveUnit = parent.unit;
    } else {
      const yieldFactor = node.recipeYield > 0 ? 100 / node.recipeYield : 1;
      effectiveQty = parent.batches * node.inputQty * yieldFactor;
      effectiveUnit = node.unit;
    }

    const childBatches = node.baseQty > 0 ? effectiveQty / node.baseQty : effectiveQty;
    stack.push({
      level: node.level,
      batches: childBatches,
      effectiveQty,
      unit: effectiveUnit,
    });

    if (node.itemType !== '원재료') continue;
    if (effectiveQty <= 0) continue;
    if (SKIP_RAW_KEYWORDS.some((kw) => node.name1.includes(kw))) continue;

    const { unitQty, unit } = normalizeUnitAndQty(effectiveQty, effectiveUnit);
    if (unitQty <= 0) continue;

    const key = `${node.code || node.name1}|${unit}`;
    const prev = aggMap.get(key);
    if (prev) {
      prev.unitQty = Math.round((prev.unitQty + unitQty) * 100) / 100;
    } else {
      aggMap.set(key, {
        rawCode: node.code,
        rawName: node.name1,
        rawName2: node.name2,
        unitQty,
        unit,
        yieldRate: 100,
      });
    }
  }

  return {
    parentCode: root.code || `FG-${Date.now().toString().slice(-6)}`,
    parentName: root.name1,
    gyeName: root.gyeName,
    rawItems: Array.from(aggMap.values()),
  };
}

// POST /api/master/product/recipe-upload
// multipart/form-data: files (or file), dryRun ('1' | '0')
export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'master', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const formData = await req.formData();
    const dryRun = String(formData.get('dryRun') ?? '1') !== '0';
    const files = formData.getAll('files').filter((f): f is File => f instanceof File);
    const single = formData.get('file');
    if (single instanceof File) files.push(single);

    if (files.length === 0) {
      return NextResponse.json(
        { success: false, error: '업로드할 레시피 마스터 파일(.csv, .xls, .xlsx)을 선택하세요.' },
        { status: 400 }
      );
    }

    const allProducts = await prisma.product.findMany({
      select: {
        id: true,
        productCode: true,
        name: true,
        category: true,
        warehouse: true,
        isUsed: true,
        status: true,
      },
    });

    const prodByCode = new Map<string, (typeof allProducts)[number]>();
    const rawMats: Array<(typeof allProducts)[number] & { cleanNorm: string }> = [];
    const finishedByNorm = new Map<string, (typeof allProducts)[number]>();

    for (const p of allProducts) {
      if (p.productCode) prodByCode.set(p.productCode.trim(), p);
      if (p.category === '완성품' || p.category === '완제품') {
        const nk = normName(p.name);
        if (nk && !finishedByNorm.has(nk)) finishedByNorm.set(nk, p);
      } else if (p.category !== '반제품') {
        rawMats.push({ ...p, cleanNorm: cleanRawNameForMatch(p.name) });
      }
    }

    const matchMaterial = (rawCode: string, rawName: string, rawName2: string) => {
      // 1. 코드 직접 매칭
      if (rawCode) {
        const byCode = prodByCode.get(rawCode);
        if (byCode && byCode.category !== '완성품' && byCode.category !== '반제품') {
          return { prod: byCode, method: 'code' as const };
        }
      }
      // 2. 정규화 품명 완전 매칭
      const clean1 = cleanRawNameForMatch(rawName);
      const clean2 = rawName2 ? cleanRawNameForMatch(rawName2) : '';
      const exact = rawMats.find(
        (m) => m.isUsed && m.cleanNorm && (m.cleanNorm === clean1 || (clean2 && m.cleanNorm === clean2))
      );
      if (exact) return { prod: exact, method: 'name' as const };

      // 3. 포함(부분) 매칭 (최소 3자 이상, 사용 중 품목 우선)
      if (clean1.length >= 3) {
        let best: (typeof rawMats)[number] | null = null;
        let bestScore = 0;
        for (const m of rawMats) {
          if (!m.cleanNorm || m.cleanNorm.length < 3) continue;
          let score = 0;
          if (m.cleanNorm.includes(clean1) || clean1.includes(m.cleanNorm)) {
            score = Math.min(m.cleanNorm.length, clean1.length) * 10;
            if (m.isUsed) score += 50;
            if (m.warehouse) score += 10;
          }
          if (score > bestScore) {
            bestScore = score;
            best = m;
          }
        }
        if (best && bestScore >= 40) {
          return { prod: best, method: 'fuzzy' as const };
        }
      }
      return { prod: null, method: 'unmatched' as const };
    };

    const results: ParsedRecipeResult[] = [];
    const errors: Array<{ fileName: string; error: string }> = [];

    for (const file of files) {
      try {
        const buf = Buffer.from(await file.arrayBuffer());
        const parsed = parseRecipeBuffer(buf, file.name);

        const existingParent =
          prodByCode.get(parsed.parentCode) ||
          finishedByNorm.get(normName(parsed.parentName)) ||
          null;

        const items: FlattenedBomItem[] = parsed.rawItems.map((it) => {
          const { prod, method } = matchMaterial(it.rawCode, it.rawName, it.rawName2);
          return {
            rawCode: it.rawCode,
            rawName: it.rawName,
            rawName2: it.rawName2,
            unitQty: it.unitQty,
            unit: it.unit,
            yieldRate: it.yieldRate,
            matchedProductId: prod?.id ?? null,
            matchedProductCode: prod?.productCode ?? '',
            matchedProductName: prod?.name ?? '',
            matchedWarehouse: prod?.warehouse ?? '',
            matchMethod: method,
          };
        });

        const matchedCount = items.filter((i) => i.matchedProductId != null).length;
        const unmatchedCount = items.length - matchedCount;

        if (!dryRun) {
          // DB 저장: 완성품 upsert + BOM 헤더/상세 갱신
          const savedParent = existingParent
            ? existingParent
            : await prisma.product.create({
                data: {
                  productCode: parsed.parentCode,
                  name: parsed.parentName,
                  category: '완성품',
                  unit: 'ea',
                  boxQty: 1,
                  isUsed: true,
                  status: '정상',
                  remark: `레시피 마스터 업로드 (${kstToday()})`,
                },
              });

          const matchedItems = items.filter((i) => i.matchedProductId != null);
          if (matchedItems.length > 0) {
            // 중복 childProductId 합산
            const byChild = new Map<number, { unitQty: number; unit: string; yieldRate: number }>();
            for (const mi of matchedItems) {
              const cid = mi.matchedProductId!;
              const prev = byChild.get(cid);
              if (prev) {
                prev.unitQty = Math.round((prev.unitQty + mi.unitQty) * 100) / 100;
              } else {
                byChild.set(cid, { unitQty: mi.unitQty, unit: mi.unit, yieldRate: mi.yieldRate });
              }
            }

            await prisma.$transaction(async (tx) => {
              const existingHeader = await tx.bomHeader.findFirst({
                where: { parentProductId: savedParent.id, isUsed: true },
                orderBy: { id: 'desc' },
              });

              if (existingHeader) {
                await tx.bomDetail.deleteMany({ where: { bomHeaderId: existingHeader.id } });
                await tx.bomHeader.update({
                  where: { id: existingHeader.id },
                  data: {
                    effectiveDate: kstToday(),
                    remark: `레시피 마스터 업로드 갱신 (${file.name})`,
                    details: {
                      create: Array.from(byChild.entries()).map(([childProductId, v]) => ({
                        childProductId,
                        unitQty: v.unitQty,
                        unit: v.unit,
                        yieldRate: v.yieldRate,
                        orderBuffer: 1.0,
                      })),
                    },
                  },
                });
              } else {
                await tx.bomHeader.create({
                  data: {
                    parentProductId: savedParent.id,
                    version: '1.0',
                    effectiveDate: kstToday(),
                    isUsed: true,
                    remark: `레시피 마스터 업로드 (${file.name})`,
                    details: {
                      create: Array.from(byChild.entries()).map(([childProductId, v]) => ({
                        childProductId,
                        unitQty: v.unitQty,
                        unit: v.unit,
                        yieldRate: v.yieldRate,
                        orderBuffer: 1.0,
                      })),
                    },
                  },
                });
              }
            });
          }

          results.push({
            fileName: file.name,
            parentCode: savedParent.productCode,
            parentName: savedParent.name,
            gyeName: parsed.gyeName,
            existingParentId: savedParent.id,
            existingParentName: savedParent.name,
            items,
            matchedCount,
            unmatchedCount,
          });
        } else {
          results.push({
            fileName: file.name,
            parentCode: parsed.parentCode,
            parentName: parsed.parentName,
            gyeName: parsed.gyeName,
            existingParentId: existingParent?.id ?? null,
            existingParentName: existingParent?.name ?? null,
            items,
            matchedCount,
            unmatchedCount,
          });
        }
      } catch (err: any) {
        errors.push({ fileName: file.name, error: err?.message || '파싱 실패' });
      }
    }

    if (!dryRun && results.length > 0) {
      invalidateLiveUsageCache();
    }

    return NextResponse.json({
      success: results.length > 0,
      data: {
        dryRun,
        results,
        errors,
      },
      error: results.length === 0 ? errors.map((e) => `${e.fileName}: ${e.error}`).join(' / ') : undefined,
    });
  } catch (error: any) {
    console.error('[POST /api/master/product/recipe-upload]', error);
    return NextResponse.json(
      { success: false, error: error?.message || '레시피 업로드 처리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
