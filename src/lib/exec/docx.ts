/** Minimal Markdown → Word (.docx): headings, paragraphs, bullet/numbered lists, tables, bold. A4, Times New Roman 12, 1.15 spacing. */
export async function markdownToDocx(md: string, title: string): Promise<Uint8Array> {
  const d = await import('docx');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType, LevelFormat, BorderStyle } = d;
  const runs = (text: string) => text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) => part.startsWith('**') && part.endsWith('**') ? new TextRun({ text: part.slice(2, -2), bold: true }) : new TextRun(part));
  const children: any[] = [];
  const lines = md.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      const cols = Math.max(...rows.map((r) => r.length));
      const width = Math.floor(9000 / cols);
      children.push(new Table({
        width: { size: width * cols, type: WidthType.DXA }, columnWidths: Array(cols).fill(width),
        rows: rows.map((r, k) => new TableRow({ children: Array.from({ length: cols }, (_, c) => new TableCell({ width: { size: width, type: WidthType.DXA }, children: [new Paragraph({ children: k === 0 ? [new TextRun({ text: r[c] ?? '', bold: true })] : runs(r[c] ?? '') })] })) })),
      }));
      children.push(new Paragraph(''));
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { children.push(new Paragraph({ heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][h[1].length - 1], children: [new TextRun(h[2].replace(/\*\*/g, ''))] })); continue; }
    if (/^---+$/.test(line.trim())) { children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999', space: 1 } }, children: [] })); continue; }
    const b = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (b) { children.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: runs(b[1]) })); continue; }
    const n = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (n) { children.push(new Paragraph({ numbering: { reference: 'numbers', level: 0 }, children: runs(n[1]) })); continue; }
    children.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, children: runs(line) }));
  }
  const doc = new Document({
    title, creator: 'PKM-PI Virtual Office',
    styles: {
      default: { document: { run: { font: 'Times New Roman', size: 24 }, paragraph: { spacing: { line: 276, after: 120 } } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Times New Roman', size: 28, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Times New Roman', size: 24, bold: true }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Times New Roman', size: 24, bold: true, italics: true }, paragraph: { spacing: { before: 160, after: 80 }, keepNext: true, outlineLevel: 2 } },
      ],
    },
    numbering: { config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
      { reference: 'numbers', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
    ] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { left: 2268, right: 1701, top: 1701, bottom: 1701 } } }, children }],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

/** Markdown → PDF (A4, Times, 12 pt, margins 4-3-3-3 cm like the docx). Headings, bullets, tables as text rows, page numbers. */
export async function markdownToPdf(md: string, title: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setCreator('PKM-PI Virtual Office'); doc.setProducer('pdf-lib');
  const [reg, bold] = await Promise.all([doc.embedFont(StandardFonts.TimesRoman), doc.embedFont(StandardFonts.TimesRomanBold)]);
  const W = 595.28, H = 841.89, cm = 28.35, L = 4 * cm, R = 3 * cm, T = 3 * cm, B = 3 * cm, maxW = W - L - R;
  // Standard fonts only encode WinAnsi: map common Unicode punctuation, drop the rest.
  const clean = (t: string) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[•●▪]/g, '-').replace(/[✓✔]/g, 'v').replace(/[✗✘]/g, 'x').replace(/\*\*|__|`/g, '').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
  let page = doc.addPage([W, H]); let y = H - T;
  const newPage = () => { page = doc.addPage([W, H]); y = H - T; };
  const write = (text: string, opt: { size?: number; font?: typeof reg; indent?: number; gap?: number } = {}) => {
    const size = opt.size ?? 12, font = opt.font ?? reg, x = L + (opt.indent ?? 0), lh = size * 1.5;
    const words = clean(text).split(/\s+/).filter(Boolean); let line = '';
    const flush = () => { if (y - lh < B) newPage(); page.drawText(line, { x, y: y - size, size, font, color: rgb(0, 0, 0) }); y -= lh; line = ''; };
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (font.widthOfTextAtSize(t, size) > maxW - (opt.indent ?? 0) && line) { flush(); line = w; } else line = t; }
    if (line) flush();
    y -= opt.gap ?? 4;
  };
  for (const raw of md.split('\n')) {
    const l = raw.trimEnd();
    if (!l.trim()) { y -= 6; continue; }
    const h = /^(#{1,3})\s+(.+)$/.exec(l);
    if (h) { y -= 6; if (y < B + 60) newPage(); write(h[2], { size: h[1].length === 1 ? 14 : 12, font: bold, gap: 6 }); continue; }
    if (/^\s*\|?\s*:?-{3,}/.test(l)) continue;
    if (/^\s*\|.*\|\s*$/.test(l)) { write(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join('   |   '), { size: 10.5, indent: 6, gap: 1 }); continue; }
    const li = /^\s*([-*]|\d+\.)\s+(.+)$/.exec(l);
    if (li) { write(`${/\d/.test(li[1]) ? li[1] : '-'} ${li[2]}`, { indent: 14, gap: 2 }); continue; }
    if (/^---+$/.test(l.trim())) { y -= 6; continue; }
    write(l);
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(String(i + 1), { x: W - R, y: B / 2, size: 10, font: reg }));
  return doc.save();
}
