import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/apiAuth';
import {
  parseRecipeWorkbookBuffer,
  upsertRecipeMasterEntries,
} from '@/lib/production/recipeMasterStore';
import type { RecipeEntry } from '@/lib/production/recipeWorkOrderEngine';

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const formData = await req.formData();
    const files = formData.getAll('files').filter((f): f is File => f instanceof File);
    const singleFile = formData.get('file');
    if (singleFile instanceof File) {
      files.push(singleFile);
    }

    if (files.length === 0) {
      return NextResponse.json(
        { success: false, error: '업로드할 레시피 마스터(.xls/.xlsx) 파일이 없습니다.' },
        { status: 400 }
      );
    }

    const parsedEntries: RecipeEntry[] = [];
    const errors: Array<{ fileName: string; error: string }> = [];

    for (const file of files) {
      try {
        const buf = Buffer.from(await file.arrayBuffer());
        const entry = parseRecipeWorkbookBuffer(buf, file.name);
        parsedEntries.push(entry);
      } catch (err: any) {
        errors.push({ fileName: file.name, error: err?.message || '파싱 실패' });
      }
    }

    if (parsedEntries.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: errors.map((e) => `${e.fileName}: ${e.error}`).join(' / '),
          errors,
        },
        { status: 400 }
      );
    }

    const saved = upsertRecipeMasterEntries(parsedEntries);

    return NextResponse.json({
      success: true,
      data: {
        uploadedCount: parsedEntries.length,
        totalRecipeCount: saved.totalCount,
        added: saved.added,
        updated: saved.updated,
        errors,
      },
    });
  } catch (error: any) {
    console.error('[POST /api/production/recipe-master/upload]', error);
    return NextResponse.json(
      { success: false, error: error?.message || '레시피 마스터 업로드 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
