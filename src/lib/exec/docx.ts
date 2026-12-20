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
