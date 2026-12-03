import { escapeHtml } from '@/lib/sanitize';

export interface ReceivingLedgerItem {
  orderDate: string;      // 발주일 또는 입고일 (YYYY-MM-DD)
  productName: string;    // 원재료명
  spec: string;           // 규격
  unit: string;           // 단위 (box 등)
  totalQty: number;       // 총입하량
  shortageQty?: number;   // 미입하량 (0이면 공란)
  expiryDate?: string;    // 유통기한
  carTemp?: string;       // 차량온도
  markStatus?: string;    // 표시사항 ('O' | 'X' | '')
  lookStatus?: string;    // 외관상태 ('O' | 'X' | '')
  carClean?: string;      // 차량청결 ('O' | 'X' | '')
  totalJudge?: string;    // 종합판정 ('O' | 'X' | '적' | '부' | '')
  remark?: string;        // 비고 (공급업체명)
  deviationNote?: string; // 이탈사항 (자동/수기)
}

export interface ReceivingLedgerPrintOptions {
  writtenDate: string; // 작성일자 YYYY-MM-DD
  items: ReceivingLedgerItem[];
  rowsPerPage?: number;
}

function formatKoreanDateFull(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '').trim());
  if (!m) return ymd || '';
  return `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일`;
}

function formatMonthDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '').trim());
  if (!m) return ymd || '';
  return `${Number(m[2])}월 ${Number(m[3])}일`;
}

function formatJudgeHtml(judge?: string): string {
  const v = String(judge || '').trim();
  if (v === 'O' || v === '적' || v === '합격') {
    return '<span class="judge-selected">적</span> / <span class="judge-dim">부</span>';
  }
  if (v === 'X' || v === '부' || v === '불합격') {
    return '<span class="judge-dim">적</span> / <span class="judge-fail">부</span>';
  }
  return '적 / 부';
}

function formatOx(val?: string): string {
  const v = String(val || '').trim().toUpperCase();
  if (v === 'O') return 'O';
  if (v === 'X') return '<span style="color:#dc2626;font-weight:900;">X</span>';
  return '';
}

/**
 * GFS-S-600-01 원.부자재입고관리대장 A4 가로 인쇄 HTML 생성
 */
export function buildReceivingLedgerPrintHtml(options: ReceivingLedgerPrintOptions): string {
  const rowsPerPage = options.rowsPerPage ?? 13;
  const items = options.items || [];
  const writtenDateKo = formatKoreanDateFull(options.writtenDate);

  const chunks: ReceivingLedgerItem[][] = [];
  for (let i = 0; i < items.length; i += rowsPerPage) {
    chunks.push(items.slice(i, i + rowsPerPage));
  }
  if (chunks.length === 0) {
    chunks.push([]);
  }

  const totalPages = chunks.length;

  const pagesHtml = chunks
    .map((chunk, pageIdx) => {
      const pageNo = pageIdx + 1;

      // 본문 13행 고정 (남은 행은 빈 행)
      const paddedRows: Array<ReceivingLedgerItem | null> = [...chunk];
      while (paddedRows.length < rowsPerPage) {
        paddedRows.push(null);
      }

      const bodyRowsHtml = paddedRows
        .map((r) => {
          if (!r) {
            return `
              <tr class="data-row">
                <td class="c">&nbsp;</td>
                <td></td>
                <td></td>
                <td class="c"></td>
                <td class="c qty-cell"></td>
                <td class="c qty-cell"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c">적 / 부</td>
                <td></td>
              </tr>
            `;
          }

          const shortageText =
            typeof r.shortageQty === 'number' && r.shortageQty > 0
              ? r.shortageQty.toLocaleString()
              : '';

          return `
            <tr class="data-row">
              <td class="c">${escapeHtml(formatMonthDay(r.orderDate))}</td>
              <td class="name-cell">${escapeHtml(r.productName)}</td>
              <td class="spec-cell">${escapeHtml(r.spec || '')}</td>
              <td class="c">${escapeHtml(r.unit || 'box')}</td>
              <td class="c qty-cell">${Number(r.totalQty || 0).toLocaleString()}</td>
              <td class="c qty-cell">${escapeHtml(shortageText)}</td>
              <td class="c mono">${escapeHtml(r.expiryDate || '')}</td>
              <td class="c mono">${escapeHtml(r.carTemp || '')}</td>
              <td class="c">${formatOx(r.markStatus)}</td>
              <td class="c">${formatOx(r.lookStatus)}</td>
              <td class="c">${formatOx(r.carClean)}</td>
              <td class="c">${formatJudgeHtml(r.totalJudge)}</td>
              <td class="c remark-cell">${escapeHtml(r.remark || '')}</td>
            </tr>
          `;
        })
        .join('');

      // 해당 페이지의 이탈사항 자동 추출 (불량 X 또는 미입하 발생 시)
      const deviations = chunk
        .filter(
          (r) =>
            r.totalJudge === 'X' ||
            r.totalJudge === '부' ||
            r.markStatus === 'X' ||
            r.lookStatus === 'X' ||
            r.carClean === 'X' ||
            (typeof r.shortageQty === 'number' && r.shortageQty > 0) ||
            Boolean(r.deviationNote)
        )
        .slice(0, 4);

      const devRowsHtml = Array.from({ length: 4 })
        .map((_, idx) => {
          const d = deviations[idx];
          if (!d) {
            return `
              <tr class="dev-row">
                <td>&nbsp;</td>
                <td></td>
                <td></td>
                <td class="c"></td>
                <td class="c"></td>
              </tr>
            `;
          }
          const reasons: string[] = [];
          if (d.deviationNote) reasons.push(d.deviationNote);
          if (typeof d.shortageQty === 'number' && d.shortageQty > 0) {
            reasons.push(`미입하 ${d.shortageQty}${d.unit || 'box'}`);
          }
          if (d.markStatus === 'X') reasons.push('표시사항 불량');
          if (d.lookStatus === 'X') reasons.push('외관상태 불량');
          if (d.carClean === 'X') reasons.push('차량청결 불량');
          if ((d.totalJudge === 'X' || d.totalJudge === '부') && reasons.length === 0) {
            reasons.push('입고검사 부적합');
          }
          return `
            <tr class="dev-row">
              <td>${escapeHtml(d.productName)}</td>
              <td>${escapeHtml(reasons.join(', '))}</td>
              <td></td>
              <td class="c"></td>
              <td class="c"></td>
            </tr>
          `;
        })
        .join('');

      return `
        <section class="page-section">
          <!-- 상단 문서 헤더 -->
          <table class="header-table">
            <tr>
              <td class="doc-meta-cell">
                <table class="doc-meta-inner">
                  <tr>
                    <th>문서번호</th>
                    <td class="mono-bold">GFS-S-600-01</td>
                  </tr>
                  <tr>
                    <th>제정일자</th>
                    <td>2017.11.17</td>
                  </tr>
                  <tr>
                    <th>개정일자</th>
                    <td>2018.05.25</td>
                  </tr>
                </table>
              </td>
              <td class="title-cell">
                <div class="title-main">원·부자재 입고관리대장</div>
                <div class="title-sub">RECEIVING INSPECTION LEDGER · HACCP QUALITY RECORD</div>
              </td>
              <td class="sign-wrap-cell">
                <table class="sign-inner">
                  <tr>
                    <th rowspan="2" class="sign-vertical">결<br/>재</th>
                    <th>작 성</th>
                    <th>검 토</th>
                    <th>승 인</th>
                  </tr>
                  <tr>
                    <td class="sign-box"></td>
                    <td class="sign-box"></td>
                    <td class="sign-box"></td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>

          <!-- 메타 정보 줄 -->
          <div class="meta-bar">
            <div class="meta-left">
              <span class="meta-chip">작성일자</span>
              <span class="meta-date">${escapeHtml(writtenDateKo)}</span>
            </div>
            <div class="meta-right">
              <span>▣ 범례: <b>양호 [O]</b> · <b>불량 [X]</b></span>
              <span>▣ 점검주기: <b>입고시</b></span>
              <span class="meta-page">Page <b>${pageNo}</b> / ${totalPages}</span>
            </div>
          </div>

          <!-- 본문 13열 테이블 -->
          <table class="main-table">
            <thead>
              <tr>
                <th style="width:6%;">발주일</th>
                <th style="width:24%;">원 &nbsp; 재 &nbsp; 료 &nbsp; 명</th>
                <th style="width:10.5%;">규 격</th>
                <th style="width:4%;">단위</th>
                <th style="width:6%;">총입하량</th>
                <th style="width:6%;">미입하량</th>
                <th style="width:8.5%;">유통기한</th>
                <th style="width:5.5%;">차량온도</th>
                <th style="width:5%;">표시사항</th>
                <th style="width:5%;">외관상태</th>
                <th style="width:5%;">차량청결</th>
                <th style="width:5.5%;">종합판정</th>
                <th style="width:9%;">비 고</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRowsHtml}
            </tbody>
          </table>

          <!-- 하단 이탈사항 표 (4행) -->
          <table class="dev-table">
            <thead>
              <tr>
                <th style="width:20%;">원재료명 (이탈 품목)</th>
                <th style="width:24%;">이 탈 사 항</th>
                <th style="width:36%;">조 치 내 역 &nbsp; 및 &nbsp; 결 과</th>
                <th style="width:10%;">완료일자</th>
                <th style="width:10%;">확인자</th>
              </tr>
            </thead>
            <tbody>
              ${devRowsHtml}
            </tbody>
          </table>

          <!-- 하단 점검 기준 각주 (2열 균형 배치) -->
          <div class="footnote">
            <div class="footnote-grid">
              <div><b>1) 농산물</b> : 이물, 부패냉해, 표면건조, 고르기, 온도상태, 중량미달, 선도불량, 표시사항, 외관상태, 이미이취, 규격준수, 표면상태</div>
              <div><b>2) 냉장제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 차량온도(0~10℃)</div>
              <div><b>3) 냉동제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 차량온도(-18℃이하)</div>
              <div><b>4) 상온제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 포장/제품상태</div>
            </div>
          </div>
        </section>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>원.부자재입고관리대장 (GFS-S-600-01)_${escapeHtml(options.writtenDate)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      color: #0f172a;
      font-size: 10.5px;
      background: #e2e8f0;
    }
    body {
      padding: 14px 12px 28px;
    }
    .no-print {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #0f172a;
      color: #fff;
      padding: 10px 16px;
      border-radius: 10px;
      margin: 0 auto 14px;
      width: 297mm;
      max-width: 100%;
      font-size: 12.5px;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    }

    /* A4 가로(297mm × 210mm) 실물 미리보기 시트 (상하 8mm, 좌우 10mm 균등 여백) */
    .page-section {
      width: 297mm;
      height: 210mm;
      padding: 8mm 10mm;
      margin: 0 auto 18px;
      background: #fff;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.14);
      border-radius: 2px;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
    }
    .page-section:last-of-type {
      page-break-after: auto;
      break-after: auto;
      margin-bottom: 0;
    }

    /* 상단 헤더 (높이 19mm 고정, 3영역 완전 정렬) */
    .header-table {
      width: 100%;
      height: 19mm;
      border-collapse: collapse;
      border: 1.5px solid #0f172a;
      flex: 0 0 auto;
    }
    .header-table > tbody > tr > td {
      padding: 0;
      vertical-align: stretch;
      border: none;
    }
    .doc-meta-cell {
      width: 58mm;
      border-right: 1px solid #0f172a !important;
    }
    .doc-meta-inner {
      width: 100%;
      height: 100%;
      border-collapse: collapse;
    }
    .doc-meta-inner tr + tr th,
    .doc-meta-inner tr + tr td {
      border-top: 0.75px solid #475569;
    }
    .doc-meta-inner th,
    .doc-meta-inner td {
      padding: 0 4px;
      font-size: 9.5px;
      text-align: center;
      height: 6.2mm;
    }
    .doc-meta-inner th {
      background: #e8eef5;
      font-weight: 800;
      color: #1e293b;
      width: 20mm;
      border-right: 0.75px solid #475569;
    }
    .mono-bold {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 800;
      letter-spacing: 0.3px;
    }

    .title-cell {
      text-align: center !important;
      vertical-align: middle !important;
      background: #ffffff;
    }
    .title-main {
      font-size: 21px;
      font-weight: 900;
      letter-spacing: 3px;
      color: #0f172a;
      line-height: 1.15;
    }
    .title-sub {
      margin-top: 2px;
      font-size: 7.5px;
      font-weight: 700;
      letter-spacing: 1.6px;
      color: #64748b;
    }

    .sign-wrap-cell {
      width: 60mm;
      border-left: 1px solid #0f172a !important;
    }
    .sign-inner {
      width: 100%;
      height: 100%;
      border-collapse: collapse;
    }
    .sign-inner th,
    .sign-inner td {
      text-align: center;
      font-size: 9.5px;
      padding: 0;
    }
    .sign-inner th {
      background: #e8eef5;
      font-weight: 800;
      color: #1e293b;
      height: 5.8mm;
      border-bottom: 0.75px solid #475569;
      border-left: 0.75px solid #475569;
    }
    .sign-inner th.sign-vertical {
      width: 7mm;
      border-left: none;
      border-bottom: none;
      line-height: 1.35;
    }
    .sign-inner td.sign-box {
      height: 13.2mm;
      border-left: 0.75px solid #475569;
      width: 17.6mm;
    }

    /* 메타 정보 바 (높이 7mm) */
    .meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      height: 7mm;
      padding: 0 1px;
      font-size: 10.5px;
      color: #1e293b;
      flex: 0 0 auto;
    }
    .meta-left {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .meta-chip {
      display: inline-block;
      background: #0f172a;
      color: #fff;
      font-size: 9px;
      font-weight: 800;
      padding: 1.5px 6px;
      border-radius: 3px;
      letter-spacing: 0.5px;
    }
    .meta-date {
      font-weight: 900;
      font-size: 11px;
      color: #0f172a;
    }
    .meta-right {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 10px;
    }
    .meta-page {
      display: inline-block;
      background: #f1f5f9;
      border: 0.75px solid #94a3b8;
      border-radius: 3px;
      padding: 1px 7px;
      font-size: 9.5px;
      color: #0f172a;
    }

    /* 본문 13열 테이블 (정확히 118.5mm: 헤더 8mm + 13행 × 8.5mm) */
    .main-table,
    .dev-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      border: 1.5px solid #0f172a;
    }
    .main-table {
      flex: 1 1 auto;
    }
    .main-table th,
    .main-table td,
    .dev-table th,
    .dev-table td {
      border: 0.75px solid #475569;
      padding: 0 5px;
      font-size: 10px;
      vertical-align: middle;
    }
    .main-table thead th {
      background: #e8eef5;
      color: #0f172a;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
      height: 8mm;
      border-bottom: 1.25px solid #0f172a;
    }
    .data-row td {
      height: 8.5mm;
    }
    .main-table tbody tr:nth-child(even) td {
      background: #f8fafc;
    }

    /* 하단 이탈사항 표 (정확히 33mm: 헤더 7mm + 4행 × 6.5mm) */
    .dev-table {
      margin-top: 2.5mm;
      flex: 0 0 auto;
    }
    .dev-table thead th {
      background: #e8eef5;
      color: #0f172a;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
      height: 7mm;
      border-bottom: 1.25px solid #0f172a;
    }
    .dev-row td {
      height: 6.5mm;
    }

    .c { text-align: center; white-space: nowrap; }
    .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 700; }
    .qty-cell { font-variant-numeric: tabular-nums; font-weight: 700; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9.5px; }
    .name-cell { font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .spec-cell { color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .remark-cell { color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .judge-selected { font-weight: 900; color: #047857; text-decoration: underline; }
    .judge-fail { font-weight: 900; color: #dc2626; text-decoration: underline; }
    .judge-dim { color: #94a3b8; }

    /* 하단 점검 기준 각주 (2×2 균형 카드, 높이 ~11.5mm) */
    .footnote {
      margin-top: 2.2mm;
      padding: 4px 8px;
      background: #f8fafc;
      border: 0.75px solid #cbd5e1;
      border-radius: 3px;
      font-size: 8.4px;
      line-height: 1.45;
      color: #334155;
      flex: 0 0 auto;
    }
    .footnote-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 12px;
      row-gap: 1.5px;
    }
    .footnote b {
      color: #0f172a;
    }

    @media print {
      .no-print { display: none !important; }
      html, body {
        width: 100%;
        height: auto;
        margin: 0;
        padding: 0;
        background: #fff !important;
      }
      .page-section {
        width: 100%;
        height: 192mm;
        padding: 0;
        margin: 0;
        box-shadow: none;
        border-radius: 0;
      }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <div>
      <b>📋 원·부자재 입고관리대장 (GFS-S-600-01)</b>
      <span style="margin-left:10px;font-size:11px;color:#cbd5e1;">작성일 ${escapeHtml(writtenDateKo)} · 총 ${items.length}품목 · ${totalPages}페이지</span>
    </div>
    <div style="display:flex;gap:8px;">
      <button onclick="window.print()" style="padding:6px 14px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:800;cursor:pointer;">인쇄 / PDF 저장</button>
      <button onclick="window.close()" style="padding:6px 12px;border:none;border-radius:6px;background:#475569;color:#fff;font-weight:700;cursor:pointer;">닫기</button>
    </div>
  </div>
  ${pagesHtml}
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;
}

