import { buildZipBuffer } from '@/lib/gfs/surveyXlsxBuilder';
import type { PrepaidRiskLevel, PrepaidVendorGroup } from '@/lib/gfs/prepaidVendors';

export interface PrepaidVendorXlsxRow {
  key: string;
  group: PrepaidVendorGroup;
  vendorNo: number;
  vendorName: string;
  displayName: string;
  productCode: string;
  boxQty: number;
  pieceUnitLabel: string;
  stockBox: number;
  stockPiece: number;
  stockFormatted: string;
  dailyUsageFormatted: string;
  stockDays: number | null;
  stockoutDate?: string;
  recommendedOrderBox?: number;
  recommendedOrderAmount?: number;
  expiryDate?: string;
  lastInDate?: string;
  risk: PrepaidRiskLevel;
  pendingBox: number;
  nextDeliveryDate: string;
  shiftFieldLabel: string;
  shiftStatus: string;
  deliveryCycle: string;
  note: string;
}

export interface BuildPrepaidVendorXlsxParams {
  asOfDate: string;
  sourceLabel: string;
  rows: PrepaidVendorXlsxRow[];
}

function escXml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdx0: number): string {
  let n = colIdx0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function cellStr(col0: number, row1: number, text: string, style: number): string {
  const ref = `${colLetter(col0)}${row1}`;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escXml(text)}</t></is></c>`;
}

function cellNum(col0: number, row1: number, val: number, style: number): string {
  const ref = `${colLetter(col0)}${row1}`;
  return `<c r="${ref}" s="${style}"><v>${val}</v></c>`;
}

export function buildPrepaidVendorXlsxBuffer(params: BuildPrepaidVendorXlsxParams): Buffer {
  const { asOfDate, sourceLabel, rows } = params;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.0&quot;일&quot;"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="10">
    <font><sz val="10"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Malgun Gothic"/></font>
    <font><sz val="9"/><color rgb="FF475569"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FFBE123C"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF1D4ED8"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF334155"/><name val="Malgun Gothic"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF1F2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="18">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="7" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="7" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const headers = [
    'No',
    '구분',
    '업체명',
    '품번',
    '제품명',
    '현재고',
    '일 사용량',
    '재고 유지일',
    '품절 예상일',
    '입고 예정',
    '권장 발주(박)',
    '예상 금액(원)',
    '유통기한',
    '최근 입고일',
    '2편 상태',
    '입고주기',
    '비고',
  ];

  const colWidths = [5, 11, 12, 15, 34, 14, 13, 11, 12, 15, 12, 14, 12, 12, 12, 9, 24];
  const colsXml = `<cols>${colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const rowXmls: string[] = [];

  rowXmls.push(
    `<row r="1" ht="28" customHeight="1">${cellStr(
      0,
      1,
      `선지급 업체 재고 및 일 사용량 (${asOfDate} 기준)`,
      1,
    )}${headers
      .slice(1)
      .map((_, idx) => cellStr(idx + 1, 1, '', 1))
      .join('')}</row>`,
  );

  rowXmls.push(
    `<row r="2" ht="18" customHeight="1">${cellStr(
      0,
      2,
      `기준 데이터: ${sourceLabel} · 총 ${rows.length}개 품목 · 위험(<3일) 로즈 / 주의(3~5일) 앰버`,
      2,
    )}${headers
      .slice(1)
      .map((_, idx) => cellStr(idx + 1, 2, '', 2))
      .join('')}</row>`,
  );

  rowXmls.push(
    `<row r="3" ht="26" customHeight="1">${headers
      .map((h, i) => cellStr(i, 3, h, 3))
      .join('')}</row>`,
  );

  rows.forEach((r, idx) => {
    const row1 = idx + 4;
    const zebra = idx % 2 === 1;
    const cCenter = zebra ? 12 : 4;
    const cLeft = zebra ? 13 : 5;
    const cRightBold = zebra ? 14 : 6;

    const daysCell =
      r.stockDays === null
        ? cellStr(7, row1, '-', cCenter)
        : cellNum(
            7,
            row1,
            r.stockDays,
            r.risk === 'danger' ? 9 : r.risk === 'warn' ? 8 : 7,
          );

    const pendingText =
      r.pendingBox > 0
        ? `+${r.pendingBox}박${r.nextDeliveryDate ? ` (${r.nextDeliveryDate.slice(5)})` : ''}`
        : '-';
    const recBox = Number(r.recommendedOrderBox) || 0;
    const recAmt = Number(r.recommendedOrderAmount) || 0;
    const shiftText = r.shiftStatus || '-';
    const shiftStyle = shiftText.startsWith('O') ? 10 : shiftText === 'X' ? 11 : cCenter;

    rowXmls.push(
      `<row r="${row1}" ht="21" customHeight="1">` +
        cellNum(0, row1, idx + 1, cCenter) +
        cellStr(1, row1, r.group === 'eprinting' ? '이프린팅(롤)' : '원재료', 16) +
        cellStr(2, row1, r.vendorName, cCenter) +
        cellStr(3, row1, r.productCode, cCenter) +
        cellStr(4, row1, r.displayName, cLeft) +
        cellStr(5, row1, r.stockFormatted, cRightBold) +
        cellStr(6, row1, r.dailyUsageFormatted, cRightBold) +
        daysCell +
        cellStr(8, row1, r.stockoutDate || '-', cCenter) +
        cellStr(9, row1, pendingText, r.pendingBox > 0 ? 15 : cCenter) +
        (recBox > 0 ? cellNum(10, row1, recBox, 17) : cellStr(10, row1, '-', cCenter)) +
        (recAmt > 0 ? cellNum(11, row1, recAmt, 17) : cellStr(11, row1, '-', cCenter)) +
        cellStr(12, row1, r.expiryDate || '-', cCenter) +
        cellStr(13, row1, r.lastInDate || '-', cCenter) +
        cellStr(14, row1, shiftText, shiftStyle) +
        cellStr(15, row1, r.deliveryCycle, cCenter) +
        cellStr(16, row1, r.note || '', cLeft) +
        `</row>`,
    );
  });

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/>
      <selection pane="bottomLeft" activeCell="A4" sqref="A4"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowXmls.join('')}</sheetData>
  <mergeCells count="2">
    <mergeCell ref="A1:${colLetter(headers.length - 1)}1"/>
    <mergeCell ref="A2:${colLetter(headers.length - 1)}2"/>
  </mergeCells>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="선지급업체재고" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
}
