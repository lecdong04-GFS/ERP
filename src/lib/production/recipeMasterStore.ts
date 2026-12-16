import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import staticRecipeMasterData from '@/data/recipeMaster.json';
import type { RecipeEntry, RecipeNode } from './recipeWorkOrderEngine';

const RECIPE_JSON_PATH = path.join(process.cwd(), 'src/data/recipeMaster.json');

export function loadRecipeMasterFromDisk(): RecipeEntry[] {
  try {
    if (fs.existsSync(RECIPE_JSON_PATH)) {
      const raw = fs.readFileSync(RECIPE_JSON_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.recipes)) {
        return parsed.recipes as RecipeEntry[];
      }
    }
  } catch (e) {
    console.warn('[recipeMasterStore] disk read fallback to static:', e);
  }
  return ((staticRecipeMasterData as any)?.recipes || []) as RecipeEntry[];
}

export function parseRecipeWorkbookBuffer(buffer: Buffer, fileName: string): RecipeEntry {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sh = wb.Sheets[wb.SheetNames[0]];
  if (!sh) throw new Error(`${fileName}: 시트가 비어 있습니다.`);

  const rows: any[][] = XLSX.utils.sheet_to_json(sh, { header: 1, defval: '' });
  const hdrIdx = rows.findIndex((r) => r.map((v) => String(v).trim()).includes('계명칭'));
  if (hdrIdx < 0) {
    throw new Error(`${fileName}: 레시피 마스터 양식('계명칭' 헤더)을 찾을 수 없습니다.`);
  }

  const hdr = rows[hdrIdx].map((v) => String(v).trim());
  const col: Record<string, number> = {};
  hdr.forEach((h, i) => {
    if (h && col[h] === undefined) col[h] = i;
  });

  const codeCol = col['품목코드'];
  if (codeCol === undefined) {
    throw new Error(`${fileName}: '품목코드' 컬럼을 찾을 수 없습니다.`);
  }

  const nodes: RecipeNode[] = [];
  for (let r = hdrIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    const seq = Number(row[0]);
    if (!Number.isFinite(seq) || seq <= 0) continue;

    let depth = -1;
    for (let c = 1; c < codeCol; c++) {
      if (String(row[c]).trim() === '▶') {
        depth = c - 1;
        break;
      }
    }
    if (depth < 0) continue;

    const code = String(row[codeCol] ?? '').trim().replace(/\.0$/, '');
    const name = String(row[col['품목명칭 1']] ?? '').trim();
    const name2 = String(row[col['품목명칭 2']] ?? '').trim();
    const gyeRaw = String(row[col['계명칭']] ?? '').trim();
    const gyeMatch = gyeRaw.match(/^(\d+)\s*:\s*(.+)$/);
    const gyeCode = gyeMatch ? gyeMatch[1] : '';
    const gyeName = gyeMatch ? gyeMatch[2].trim() : gyeRaw;
    const category = String(row[col['품목구분']] ?? '').trim();
    const baseQty = Number(row[col['생산 기준량']]) || 1;
    const inputQty = Number(row[col['투입량']]) || 0;
    const unit = String(row[col['단위']] ?? '').trim();
    const ratio = Number(row[col['비율']]) || 1;
    const masterYield = Number(row[col['마스터수율']]) || 100;
    const recipeYieldRaw = Number(row[col['레시피수율']]) || 100;
    const recipeYield = recipeYieldRaw >= 1 && recipeYieldRaw <= 10000 ? recipeYieldRaw : 100;

    nodes.push({
      seq,
      depth,
      code,
      name,
      ...(name2 ? { name2 } : {}),
      gyeCode,
      gyeName,
      gyeRaw,
      category,
      baseQty,
      inputQty,
      unit,
      ratio,
      masterYield,
      recipeYield,
    });
  }

  const root = nodes.find((n) => n.depth === 0) || nodes[0];
  if (!root || nodes.length === 0) {
    throw new Error(`${fileName}: 유효한 레시피 행이 없습니다.`);
  }

  return {
    fileName: fileName.normalize('NFC'),
    productCode: root.code,
    productName: root.name,
    gyeCode: root.gyeCode,
    gyeName: root.gyeName,
    nodes,
  };
}

export function upsertRecipeMasterEntries(newEntries: RecipeEntry[]): {
  totalCount: number;
  added: string[];
  updated: string[];
} {
  const existing = loadRecipeMasterFromDisk();
  const byKey = new Map<string, RecipeEntry>();
  for (const r of existing) {
    const k = (r.productCode || r.productName).trim();
    byKey.set(k, r);
  }

  const added: string[] = [];
  const updated: string[] = [];

  for (const entry of newEntries) {
    const k = (entry.productCode || entry.productName).trim();
    if (byKey.has(k)) {
      updated.push(entry.productName);
    } else {
      added.push(entry.productName);
    }
    byKey.set(k, entry);
  }

  const merged = Array.from(byKey.values()).sort((a, b) =>
    a.productName.localeCompare(b.productName, 'ko')
  );

  fs.mkdirSync(path.dirname(RECIPE_JSON_PATH), { recursive: true });
  fs.writeFileSync(
    RECIPE_JSON_PATH,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        count: merged.length,
        recipes: merged,
      },
      null,
      2
    ),
    'utf-8'
  );

  return { totalCount: merged.length, added, updated };
}
