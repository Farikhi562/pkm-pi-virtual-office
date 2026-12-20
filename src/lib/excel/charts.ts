/**
 * Native Excel charts (DrawingML, ECMA-376) added to an .xlsx produced by exceljs, which cannot write charts itself.
 * Charts reference worksheet ranges (so they update when the data changes) and carry cached values so viewers
 * that do not recalculate still show them. inspectCharts() re-reads them for verification.
 */
import JSZip from 'jszip';

export type ChartType = 'column' | 'bar' | 'line' | 'pie' | 'area';
export interface ChartSeries { name: string; ref: string; values: number[] }
export interface ChartSpec { sheet: string; type: ChartType; title: string; catRef: string; categories: string[]; series: ChartSeries[]; from: { col: number; row: number }; to: { col: number; row: number } }

const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_DRAWING = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing';
const REL_CHART = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart';
const CT_DRAWING = 'application/vnd.openxmlformats-officedocument.drawing+xml';
const CT_CHART = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
const PALETTE = ['1F3A5F', '5B8DEF', 'F4B400', '2EC4B6', 'EF4444', 'A879FF', '22C55E', 'F97316'];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const absRef = (sheet: string, a1: string) => `'${sheet.replace(/'/g, "''")}'!${a1.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`;

function strCache(vals: string[]) { return `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(String(v))}</c:v></c:pt>`).join('')}</c:strCache>`; }
function numCache(vals: number[]) { return `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(v) ? v : 0}</c:v></c:pt>`).join('')}</c:numCache>`; }
function fill(color: string) { return `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`; }

function chartXml(c: ChartSpec) {
  const ser = (s: ChartSeries, i: number, extra = '') => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>${c.type === 'pie' ? '' : c.type === 'line' ? `<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${PALETTE[i % PALETTE.length]}"/></a:solidFill></a:ln></c:spPr>` : fill(PALETTE[i % PALETTE.length])}${extra}<c:cat><c:strRef><c:f>${esc(c.catRef)}</c:f>${strCache(c.categories)}</c:strRef></c:cat><c:val><c:numRef><c:f>${esc(s.ref)}</c:f>${numCache(s.values)}</c:numRef></c:val>${c.type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  const axes = (catPos: string, valPos: string) => `<c:catAx><c:axId val="500000001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${catPos}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="500000002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="500000002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${valPos}"/><c:majorGridlines/><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="500000001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  let plot: string;
  if (c.type === 'pie') {
    const s = c.series[0];
    const dpts = c.categories.map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/>${fill(PALETTE[i % PALETTE.length])}</c:dPt>`).join('');
    plot = `<c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${esc(s.name)}</c:v></c:tx>${dpts}<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls><c:cat><c:strRef><c:f>${esc(c.catRef)}</c:f>${strCache(c.categories)}</c:strRef></c:cat><c:val><c:numRef><c:f>${esc(s.ref)}</c:f>${numCache(s.values)}</c:numRef></c:val></c:ser><c:firstSliceAng val="0"/></c:pieChart>`;
  } else if (c.type === 'line') {
    plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${c.series.map((s, i) => ser(s, i, '<c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>')).join('')}<c:marker val="1"/><c:axId val="500000001"/><c:axId val="500000002"/></c:lineChart>${axes('b', 'l')}`;
  } else if (c.type === 'area') {
    plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${c.series.map((s, i) => ser(s, i)).join('')}<c:axId val="500000001"/><c:axId val="500000002"/></c:areaChart>${axes('b', 'l')}`;
  } else {
    const dir = c.type === 'bar' ? 'bar' : 'col';
    plot = `<c:barChart><c:barDir val="${dir}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${c.series.map((s, i) => ser(s, i, '<c:invertIfNegative val="0"/>')).join('')}<c:gapWidth val="80"/><c:axId val="500000001"/><c:axId val="500000002"/></c:barChart>${axes(dir === 'bar' ? 'l' : 'b', dir === 'bar' ? 'b' : 'l')}`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="id-ID" sz="1300" b="1"/><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

function anchor(c: ChartSpec, idx: number, relId: string) {
  return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c.from.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.from.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.to.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.to.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${idx + 2}" name="Chart ${idx + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" xmlns:r="${NS_R}" r:id="${relId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
}

async function sheetPaths(zip: JSZip) {
  const wb = await zip.file('xl/workbook.xml')!.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  const map = new Map<string, string>();
  for (const m of wb.matchAll(/<sheet\b[^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"[^>]*\/>/g)) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${m[2]}"[^>]*/>`).exec(rels)?.[0] ?? '';
    const target = /Target="([^"]+)"/.exec(rel)?.[1];
    if (target) map.set(m[1].replace(/&amp;/g, '&').replace(/&apos;/g, "'"), target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  return map;
}

export async function addCharts(xlsx: Uint8Array, charts: ChartSpec[]): Promise<Uint8Array> {
  if (!charts.length) return xlsx;
  const zip = await JSZip.loadAsync(xlsx);
  const paths = await sheetPaths(zip);
  let ct = await zip.file('[Content_Types].xml')!.async('string');
  let chartNo = Object.keys(zip.files).filter((f) => /^xl\/charts\/chart\d+\.xml$/.test(f)).length;
  let drawingNo = Object.keys(zip.files).filter((f) => /^xl\/drawings\/drawing\d+\.xml$/.test(f)).length;
  const bySheet = new Map<string, ChartSpec[]>();
  for (const c of charts) bySheet.set(c.sheet, [...(bySheet.get(c.sheet) ?? []), c]);
  for (const [sheet, list] of bySheet) {
    const sheetPath = paths.get(sheet);
    if (!sheetPath) throw new Error(`addCharts: sheet "${sheet}" not found.`);
    const dNo = ++drawingNo;
    const anchors: string[] = []; const dRels: string[] = [];
    list.forEach((c, i) => {
      const n = ++chartNo;
      zip.file(`xl/charts/chart${n}.xml`, chartXml(c));
      ct = ct.replace('</Types>', `<Override PartName="/xl/charts/chart${n}.xml" ContentType="${CT_CHART}"/></Types>`);
      dRels.push(`<Relationship Id="rId${i + 1}" Type="${REL_CHART}" Target="../charts/chart${n}.xml"/>`);
      anchors.push(anchor(c, i, `rId${i + 1}`));
    });
    zip.file(`xl/drawings/drawing${dNo}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS_A}">${anchors.join('')}</xdr:wsDr>`);
    zip.file(`xl/drawings/_rels/drawing${dNo}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${dRels.join('')}</Relationships>`);
    ct = ct.replace('</Types>', `<Override PartName="/xl/drawings/drawing${dNo}.xml" ContentType="${CT_DRAWING}"/></Types>`);
    // Link the drawing from the worksheet.
    const relsPath = sheetPath.replace(/worksheets\/(sheet\d+\.xml)$/, 'worksheets/_rels/$1.rels');
    let rels = (await zip.file(relsPath)?.async('string')) ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    const rid = `rIdDrw${dNo}`;
    rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="${REL_DRAWING}" Target="../drawings/drawing${dNo}.xml"/></Relationships>`);
    zip.file(relsPath, rels);
    let sx = await zip.file(sheetPath)!.async('string');
    if (!/xmlns:r=/.test(sx.slice(0, 600))) sx = sx.replace('<worksheet ', `<worksheet xmlns:r="${NS_R}" `);
    if (/<drawing\b/.test(sx)) throw new Error(`addCharts: sheet "${sheet}" already has a drawing.`);
    const tag = `<drawing r:id="${rid}"/>`;
    // Schema order: drawing comes after page setup/header-footer/breaks and before legacyDrawing, tableParts and extLst.
    const before = /<(legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/.exec(sx);
    sx = before ? sx.slice(0, before.index) + tag + sx.slice(before.index) : sx.replace('</worksheet>', `${tag}</worksheet>`);
    zip.file(sheetPath, sx);
  }
  zip.file('[Content_Types].xml', ct);
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}

export interface ChartInfo { sheet: string; part: string; type: string; title: string; refs: string[]; series: number }
/** Lists the charts actually present in a workbook (sheet → drawing → chart), for verification. */
export async function inspectCharts(xlsx: Uint8Array): Promise<ChartInfo[]> {
  const zip = await JSZip.loadAsync(xlsx);
  const out: ChartInfo[] = [];
  for (const [sheet, path] of await sheetPaths(zip)) {
    const sx = (await zip.file(path)?.async('string')) ?? '';
    const rid = /<drawing r:id="([^"]+)"/.exec(sx)?.[1];
    if (!rid) continue;
    const rels = (await zip.file(path.replace(/worksheets\/(sheet\d+\.xml)$/, 'worksheets/_rels/$1.rels'))?.async('string')) ?? '';
    const dTarget = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1];
    if (!dTarget) continue;
    const dPath = `xl/${dTarget.replace(/^\.\.\//, '')}`;
    const dRels = (await zip.file(dPath.replace(/drawings\/(drawing\d+\.xml)$/, 'drawings/_rels/$1.rels'))?.async('string')) ?? '';
    for (const m of dRels.matchAll(/Target="\.\.\/charts\/(chart\d+\.xml)"/g)) {
      const part = `xl/charts/${m[1]}`;
      const cx = (await zip.file(part)?.async('string')) ?? '';
      out.push({ sheet, part, type: /<c:(barChart|lineChart|pieChart|areaChart)/.exec(cx)?.[1] ?? 'unknown', title: /<a:t>([^<]*)<\/a:t>/.exec(cx)?.[1] ?? '', refs: [...cx.matchAll(/<c:f>([^<]+)<\/c:f>/g)].map((x) => x[1].replace(/&apos;/g, "'").replace(/&amp;/g, '&')), series: (cx.match(/<c:ser>/g) ?? []).length });
    }
  }
  return out;
}

/** Workbooks with charts, pivot tables or macros made by other software cannot be edited safely by the app. */
export async function unsafeToEdit(xlsx: Uint8Array): Promise<string[]> {
  const zip = await JSZip.loadAsync(xlsx);
  const f = Object.keys(zip.files);
  const out: string[] = [];
  if (f.some((x) => x.startsWith('xl/charts/'))) out.push('charts');
  if (f.some((x) => x.startsWith('xl/pivotTables/') || x.startsWith('xl/pivotCache/'))) out.push('pivot tables');
  if (f.some((x) => x.includes('vbaProject'))) out.push('macros');
  return out;
}
