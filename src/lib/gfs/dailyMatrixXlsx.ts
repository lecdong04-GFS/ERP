import { buildZipBuffer } from '@/lib/gfs/surveyXlsxBuilder';

export interface DailyMatrixXlsxDayCell {
  inBox: number;
  stockBag: number | null;
  stockBox: number | null;
  orderBox: number;
}

export interface DailyMatrixXlsxRow {
  warehouse: string;
  supplier: string;
  name: string;
  boxQty: number;
  totalIn: number;
  totalOrder: number;
  latestStockBag: number | null;
  latestStockBox: number | null;
  days: Record<string, DailyMatrixXlsxDayCell>;
}

export interface BuildDailyMatrixXlsxParams {
  startDate: string;
  endDate: string;
  dates: string[];
  rows: DailyMatrixXlsxRow[];
  stockUnit: 'box' | 'bag';
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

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

function getWeekdayIdx(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

function cellInlineStr(col0: number, row1: number, text: string, style: number): string {
  const ref = `${colLetter(col0)}${row1}`;
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escXml(text)}</t></is></c>`;
}

function cellNum(col0: number, row1: number, val: number, style: number): string {
  const ref = `${colLetter(col0)}${row1}`;
  return `<c r="${ref}" s="${style}"><v>${val}</v></c>`;
}

function cellBlank(col0: number, row1: number, style: number): string {
  const ref = `${colLetter(col0)}${row1}`;
  return `<c r="${ref}" s="${style}"/>`;
}

/**
 * 원·부자재 수불 관리대장 Excel (.xlsx) 생성
 * - A~H열 (No·창고·거래처·원재료명·입수·총입고·최신재고·총발주) + 1~2행 헤더 틀 고정 (freeze pane at I3)
 */
export function buildDailyMatrixXlsxBuffer(params: BuildDailyMatrixXlsxParams): Buffer {
  const { dates, rows, stockUnit } = params;
  const stockLabel = stockUnit === 'box' ? '재고(box)' : '재고(봉)';

  // Style indices:
  // 0: default
  // 1: header base (slate fill, bold, center)
  // 2: header sat (light blue fill, blue text, bold, center)
  // 3: header sun (light rose fill, red text, bold, center)
  // 4: subheader in (emerald tint, emerald bold, center)
  // 5: subheader stock (slate tint, dark bold, center)
  // 6: subheader order (blue tint, blue bold, center)
  // 7: text center (thin border)
  // 8: text left (thin border)
  // 9: num normal (thin border, right)
  // 10: num in (emerald tint, emerald bold, right)
  // 11: num stock (bold dark, right)
  // 12: num order (blue tint, blue bold, right)
  // 13: blank cell (thin border)
  // 14: text left zebra
  // 15: text center zebra
  // 16: num normal zebra
  // 17: num stock zebra
  // 18: blank zebra
  // 19: summary num in
  // 20: summary num stock
  // 21: summary num order

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0.#"/>
  </numFmts>
  <fonts count="8">
    <font><sz val="10"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E293B"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF1D4ED8"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FFBE123C"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="9"/><color rgb="FF047857"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="9"/><color rgb="FF1D4ED8"/><name val="Malgun Gothic"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE4E6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="medium"><color rgb="FF64748B"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="22">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="6" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="2" fillId="6" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="2" fillId="6" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  // Columns widths: A..H (8 cols) + dates * 3 cols
  const colDefs: string[] = [
    `<col min="1" max="1" width="5.5" customWidth="1"/>`,
    `<col min="2" max="2" width="8.5" customWidth="1"/>`,
    `<col min="3" max="3" width="18" customWidth="1"/>`,
    `<col min="4" max="4" width="36" customWidth="1"/>`,
    `<col min="5" max="5" width="7" customWidth="1"/>`,
    `<col min="6" max="6" width="8.5" customWidth="1"/>`,
    `<col min="7" max="7" width="9.5" customWidth="1"/>`,
    `<col min="8" max="8" width="8.5" customWidth="1"/>`,
  ];
  for (let i = 0; i < dates.length; i++) {
    const c1 = 9 + i * 3;
    colDefs.push(`<col min="${c1}" max="${c1}" width="6.5" customWidth="1"/>`);
    colDefs.push(`<col min="${c1 + 1}" max="${c1 + 1}" width="7.5" customWidth="1"/>`);
    colDefs.push(`<col min="${c1 + 2}" max="${c1 + 2}" width="6.5" customWidth="1"/>`);
  }

  // Merges
  const merges: string[] = [
    'A1:A2',
    'B1:B2',
    'C1:C2',
    'D1:D2',
    'E1:E2',
    'F1:H1',
  ];
  for (let i = 0; i < dates.length; i++) {
    const startCol = 8 + i * 3;
    merges.push(`${colLetter(startCol)}1:${colLetter(startCol + 2)}1`);
  }

  // Row 1 & Row 2
  const r1: string[] = [
    cellInlineStr(0, 1, 'No', 1),
    cellInlineStr(1, 1, '창고', 1),
    cellInlineStr(2, 1, '거래처', 1),
    cellInlineStr(3, 1, '원재료명', 1),
    cellInlineStr(4, 1, '입수', 1),
    cellInlineStr(5, 1, `기간 요약 (${stockUnit === 'box' ? 'box' : '재고:봉'})`, 1),
    cellBlank(6, 1, 1),
    cellBlank(7, 1, 1),
  ];
  const r2: string[] = [
    cellBlank(0, 2, 1),
    cellBlank(1, 2, 1),
    cellBlank(2, 2, 1),
    cellBlank(3, 2, 1),
    cellBlank(4, 2, 1),
    cellInlineStr(5, 2, '총입고', 4),
    cellInlineStr(6, 2, stockLabel, 5),
    cellInlineStr(7, 2, '총발주', 6),
  ];

  for (let i = 0; i < dates.length; i++) {
    const dt = dates[i];
    const wd = getWeekdayIdx(dt);
    const hdrStyle = wd === 0 ? 3 : wd === 6 ? 2 : 1;
    const baseCol = 8 + i * 3;
    r1.push(cellInlineStr(baseCol, 1, `${dt.slice(5)}(${WEEKDAYS[wd]})`, hdrStyle));
    r1.push(cellBlank(baseCol + 1, 1, hdrStyle));
    r1.push(cellBlank(baseCol + 2, 1, hdrStyle));

    r2.push(cellInlineStr(baseCol, 2, '입고', 4));
    r2.push(cellInlineStr(baseCol + 1, 2, '재고', 5));
    r2.push(cellInlineStr(baseCol + 2, 2, '발주', 6));
  }

  const sheetRows: string[] = [
    `<row r="1" ht="22" customHeight="1">${r1.join('')}</row>`,
    `<row r="2" ht="20" customHeight="1">${r2.join('')}</row>`,
  ];

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const row1 = idx + 3;
    const zebra = idx % 2 === 1;
    const sCenter = zebra ? 15 : 7;
    const sLeft = zebra ? 14 : 8;
    const sNum = zebra ? 16 : 9;
    const sStock = zebra ? 17 : 11;
    const sBlank = zebra ? 18 : 13;

    const latestStock = stockUnit === 'box' ? r.latestStockBox : r.latestStockBag;
    const cells: string[] = [
      cellNum(0, row1, idx + 1, sCenter),
      cellInlineStr(1, row1, r.warehouse, sCenter),
      cellInlineStr(2, row1, r.supplier, sLeft),
      cellInlineStr(3, row1, r.name, sLeft),
      cellNum(4, row1, r.boxQty, sNum),
      r.totalIn > 0 ? cellNum(5, row1, r.totalIn, 19) : cellBlank(5, row1, sBlank),
      latestStock !== null ? cellNum(6, row1, latestStock, 20) : cellBlank(6, row1, sBlank),
      r.totalOrder > 0 ? cellNum(7, row1, r.totalOrder, 21) : cellBlank(7, row1, sBlank),
    ];

    for (let i = 0; i < dates.length; i++) {
      const dt = dates[i];
      const cell = r.days[dt];
      const baseCol = 8 + i * 3;
      const stVal = stockUnit === 'box' ? cell?.stockBox : cell?.stockBag;

      cells.push(
        cell?.inBox ? cellNum(baseCol, row1, cell.inBox, 10) : cellBlank(baseCol, row1, sBlank),
      );
      cells.push(
        stVal !== null && stVal !== undefined
          ? cellNum(baseCol + 1, row1, stVal, sStock)
          : cellBlank(baseCol + 1, row1, sBlank),
      );
      cells.push(
        cell?.orderBox
          ? cellNum(baseCol + 2, row1, cell.orderBox, 12)
          : cellBlank(baseCol + 2, row1, sBlank),
      );
    }

    sheetRows.push(`<row r="${row1}" ht="19" customHeight="1">${cells.join('')}</row>`);
  }

  // ★ 핵심: A~H열 (xSplit="8") 및 1~2행 (ySplit="2") 틀 고정 (topLeftCell="I3")
  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane xSplit="8" ySplit="2" topLeftCell="I3" activePane="bottomRight" state="frozen"/>
      <selection pane="topRight" activeCell="I1" sqref="I1"/>
      <selection pane="bottomLeft" activeCell="A3" sqref="A3"/>
      <selection pane="bottomRight" activeCell="I3" sqref="I3"/>
    </sheetView>
  </sheetViews>
  <cols>${colDefs.join('')}</cols>
  <sheetData>${sheetRows.join('')}</sheetData>
  <mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="0" fitToHeight="0"/>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="원부자재수불대장" sheetId="1" r:id="rId1"/></sheets>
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
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>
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
    { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
  ]);
}
