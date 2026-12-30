import { escapeHtml } from '@/lib/sanitize';

export type PrepaidTaxType = 'tax' | 'free';

export interface PrepaidPaymentItem {
  id: string;
  vendorName: string;
  productName: string;
  unitPrice: number;
  taxType: PrepaidTaxType;
  dailyQty: Record<string, number>;
  remark?: string;
}

export interface PrepaidPaymentSheetData {
  month: string; // YYYY-MM
  dates: string[]; // YYYY-MM-DD sorted
  approvalLabels: [string, string]; // e.g. ['결재', '결재'] or ['담당', '대표이사']
  items: PrepaidPaymentItem[];
  updatedAt?: string;
}

export function calcLineAmounts(qty: number, unitPrice: number, taxType: PrepaidTaxType) {
  const q = Math.max(0, Number(qty) || 0);
  const p = Math.max(0, Number(unitPrice) || 0);
  const supply = Math.round(q * p);
  const vat = taxType === 'tax' ? Math.round(supply * 0.1) : 0;
  return { qty: q, supply, vat, total: supply + vat };
}

function fmtNum(n: number): string {
  if (!n) return '';
  return Math.round(n).toLocaleString('ko-KR');
}

function fmtMoney(n: number): string {
  return Math.round(n).toLocaleString('ko-KR');
}

function fmtDateDot(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.`;
}

export function buildPrepaidPaymentRequestPrintHtml(
  sheet: PrepaidPaymentSheetData,
  focusDate?: string
): string {
  const [yearStr = '2026', monthStr = '12'] = String(sheet.month || '').split('-');
  const yearNum = Number(yearStr);
  const monthNum = Number(monthStr);
  const datesToShow =
    focusDate && sheet.dates.includes(focusDate)
      ? [focusDate]
      : [...sheet.dates].sort();

  const [label1, label2] = sheet.approvalLabels || ['담당', '대표이사'];

  const activeItems = sheet.items.filter(
    (it) =>
      it.vendorName.trim() ||
      it.productName.trim() ||
      datesToShow.some((d) => (Number(it.dailyQty[d]) || 0) > 0)
  );

  // Build rows with monthly cumulative + per-date columns
  let sumMonthQty = 0;
  let sumMonthSupply = 0;
  let sumMonthVat = 0;
  let sumMonthTotal = 0;

  const dateTotals: Record<string, { qty: number; supply: number; vat: number; total: number }> = {};
  for (const d of datesToShow) {
    dateTotals[d] = { qty: 0, supply: 0, vat: 0, total: 0 };
  }

  const rowsHtml = activeItems
    .map((it, idx) => {
      let mQty = 0;
      let mSupply = 0;
      let mVat = 0;
      let mTotal = 0;

      for (const d of sheet.dates) {
        const c = calcLineAmounts(it.dailyQty[d] || 0, it.unitPrice, it.taxType);
        mQty += c.qty;
        mSupply += c.supply;
        mVat += c.vat;
        mTotal += c.total;
      }

      sumMonthQty += mQty;
      sumMonthSupply += mSupply;
      sumMonthVat += mVat;
      sumMonthTotal += mTotal;

      const dateCells = datesToShow
        .map((d) => {
          const c = calcLineAmounts(it.dailyQty[d] || 0, it.unitPrice, it.taxType);
          dateTotals[d].qty += c.qty;
          dateTotals[d].supply += c.supply;
          dateTotals[d].vat += c.vat;
          dateTotals[d].total += c.total;
          return `
            <td class="num">${fmtNum(c.qty)}</td>
            <td class="num">${c.total > 0 ? fmtMoney(c.total) : ''}</td>
          `;
        })
        .join('');

      const taxBadge =
        it.taxType === 'tax'
          ? '<span class="tax">과세</span>'
          : '<span class="free">면세</span>';

      return `
        <tr>
          <td class="ctr">${idx + 1}</td>
          <td>${escapeHtml(it.vendorName)}</td>
          <td>${escapeHtml(it.productName)}</td>
          <td class="num">${it.unitPrice ? fmtMoney(it.unitPrice) : ''}</td>
          <td class="ctr">${taxBadge}</td>
          <td class="num month-col">${fmtNum(mQty)}</td>
          <td class="num month-col">${mSupply > 0 ? fmtMoney(mSupply) : ''}</td>
          <td class="num month-col">${mVat > 0 ? fmtMoney(mVat) : ''}</td>
          <td class="num month-col bold">${mTotal > 0 ? fmtMoney(mTotal) : ''}</td>
          ${dateCells}
        </tr>
      `;
    })
    .join('');

  // Pad to minimum 12 rows so the approval sheet looks crisp like the Excel form
  const minRows = 12;
  const padCount = Math.max(0, minRows - activeItems.length);
  const padRowsHtml = Array.from({ length: padCount })
    .map(
      () => `
        <tr class="pad-row">
          <td></td><td></td><td></td><td></td><td></td>
          <td class="month-col"></td><td class="month-col"></td><td class="month-col"></td><td class="month-col"></td>
          ${datesToShow.map(() => '<td></td><td></td>').join('')}
        </tr>
      `
    )
    .join('');

  const dateHeaderTop = datesToShow
    .map((d) => `<th colspan="2" class="date-th">${escapeHtml(fmtDateDot(d))}</th>`)
    .join('');

  const dateHeaderSub = datesToShow
    .map(() => `<th class="sub-th">수량</th><th class="sub-th">합계(VAT포함)</th>`)
    .join('');

  const dateTotalSupplyCells = datesToShow
    .map(
      (d) => `
        <td class="num">${fmtNum(dateTotals[d].qty)}</td>
        <td class="num">${fmtMoney(dateTotals[d].supply)}</td>
      `
    )
    .join('');

  const dateTotalVatCells = datesToShow
    .map(
      (d) => `
        <td class="ctr">-</td>
        <td class="num">${fmtMoney(dateTotals[d].vat)}</td>
      `
    )
    .join('');

  const dateTotalGrandCells = datesToShow
    .map(
      (d) => `
        <td class="num">${fmtNum(dateTotals[d].qty)}</td>
        <td class="num bold">${fmtMoney(dateTotals[d].total)}</td>
      `
    )
    .join('');

  const titleSuffix = focusDate ? ` (${fmtDateDot(focusDate)})` : ` (${yearNum}년 ${monthNum}월)`;

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>거래처 선지급 요청서${escapeHtml(titleSuffix)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 16px;
      background: #f1f5f9;
      font-variant-numeric: tabular-nums;
    }
    .toolbar {
      max-width: 1120px;
      margin: 0 auto 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
    }
    .print-btn {
      background: #0f172a;
      color: #fff;
      border: none;
      padding: 8px 16px;
      border-radius: 6px;
      font-weight: 700;
      cursor: pointer;
    }
    .sheet {
      max-width: 1120px;
      margin: 0 auto;
      background: #fff;
      border: 2px solid #0f172a;
      padding: 16px 18px;
    }
    table.ledger {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    table.ledger th, table.ledger td {
      border: 1px solid #334155;
      padding: 5px 6px;
      vertical-align: middle;
    }
    .title-cell {
      font-size: 20px;
      font-weight: 900;
      letter-spacing: 0.14em;
      text-align: center;
      background: #e2e8f0;
      padding: 10px 8px !important;
    }
    .appr-lbl {
      font-size: 11px;
      font-weight: 800;
      background: #f1f5f9;
      text-align: center;
      width: 48px;
      white-space: nowrap;
    }
    .appr-box {
      height: 46px;
      text-align: center;
      font-size: 10px;
      color: #94a3b8;
    }
    .year-cell {
      font-size: 16px;
      font-weight: 900;
      text-align: center;
      letter-spacing: 0.08em;
      background: #f8fafc;
    }
    .col-th {
      background: #cbd5e1;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
    }
    .month-th {
      background: #dbeafe;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
    }
    .date-th {
      background: #fef3c7;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
    }
    .sub-th {
      background: #f1f5f9;
      font-weight: 700;
      font-size: 10.5px;
      text-align: center;
      white-space: nowrap;
    }
    .month-col { background: #f8fbff; }
    .num { text-align: right; white-space: nowrap; }
    .ctr { text-align: center; white-space: nowrap; }
    .bold { font-weight: 800; }
    .pad-row td { height: 22px; }
    .tax { font-size: 9.5px; font-weight: 700; color: #1d4ed8; }
    .free { font-size: 9.5px; font-weight: 700; color: #047857; }
    .sum-row td { background: #f1f5f9; font-weight: 700; }
    .grand-row td { background: #e2e8f0; font-weight: 900; font-size: 11.5px; }
    .foot-note {
      margin-top: 8px;
      font-size: 10.5px;
      color: #475569;
      display: flex;
      justify-content: space-between;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border-width: 1.5px; max-width: none; padding: 10px 12px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>거래처 선지급 요청서</strong>${escapeHtml(titleSuffix)} · A4 가로 인쇄용</span>
    <button class="print-btn" onclick="window.print()">인쇄 / PDF 저장</button>
  </div>
  <div class="sheet">
    <table class="ledger">
      <thead>
        <tr>
          <th colspan="5" class="title-cell">거래처 선지급 요청서</th>
          <th class="appr-lbl">${escapeHtml(label1)}</th>
          <th colspan="3" class="appr-box"></th>
          <th class="appr-lbl" ${datesToShow.length > 0 ? '' : 'style="display:none;"'}>${escapeHtml(label2)}</th>
          <th colspan="${Math.max(1, datesToShow.length * 2 - 1)}" class="appr-box" ${datesToShow.length > 0 ? '' : 'style="display:none;"'}></th>
        </tr>
        <tr>
          <th class="col-th" style="width:36px;">년도</th>
          <th colspan="4" class="year-cell">${yearNum}. 년</th>
          <th colspan="4" class="month-th">${monthNum}. 월 누적 (부가세 자동)</th>
          ${dateHeaderTop}
        </tr>
        <tr>
          <th class="col-th" style="width:36px;">No.</th>
          <th class="col-th" style="width:128px;">거래처명</th>
          <th class="col-th">제품명</th>
          <th class="col-th" style="width:74px;">단가</th>
          <th class="col-th" style="width:42px;">구분</th>
          <th class="sub-th" style="width:48px;">수량</th>
          <th class="sub-th" style="width:80px;">공급가액</th>
          <th class="sub-th" style="width:68px;">부가세</th>
          <th class="sub-th" style="width:86px;">합계금액</th>
          ${dateHeaderSub}
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        ${padRowsHtml}
      </tbody>
      <tfoot>
        <tr class="sum-row">
          <td colspan="5" class="ctr">공급가액 소계</td>
          <td class="num">${fmtNum(sumMonthQty)}</td>
          <td class="num">${fmtMoney(sumMonthSupply)}</td>
          <td class="ctr">-</td>
          <td class="ctr">-</td>
          ${dateTotalSupplyCells}
        </tr>
        <tr class="sum-row">
          <td colspan="5" class="ctr">부가세 (과세 10% · 면세 0%)</td>
          <td class="ctr">-</td>
          <td class="ctr">-</td>
          <td class="num">${fmtMoney(sumMonthVat)}</td>
          <td class="ctr">-</td>
          ${dateTotalVatCells}
        </tr>
        <tr class="grand-row">
          <td colspan="5" class="ctr">합 계 (결제 요청 총액)</td>
          <td class="num">${fmtNum(sumMonthQty)}</td>
          <td class="num">${fmtMoney(sumMonthSupply)}</td>
          <td class="num">${fmtMoney(sumMonthVat)}</td>
          <td class="num">₩${fmtMoney(sumMonthTotal)}</td>
          ${dateTotalGrandCells}
        </tr>
      </tfoot>
    </table>
    <div class="foot-note">
      <span>※ 과세 품목은 공급가액의 10% 부가세가 자동 계산됩니다. (면세 품목 0%)</span>
      <span>주식회사 지에프에스 · 출력일 ${escapeHtml(new Date().toISOString().slice(0, 10))}</span>
    </div>
  </div>
</body>
</html>`;
}
