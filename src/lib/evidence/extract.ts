/** Turns uploaded documents and typed notes into labelled segments the AI must cite ("EV-003 p.2", "EV-003 ¶4"). */
export interface Segment { ref: string; text: string }
const MAX_SEG = 1800;

function splitParagraphs(text: string): string[] {
  return text.replace(/\r/g, '').split(/\n\s*\n|\n(?=[-•*\d]+[.)]?\s)/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p.length > 1);
}
function chunk(s: string): string[] {
  if (s.length <= MAX_SEG) return [s];
  const out: string[] = []; let cur = '';
  for (const sentence of s.split(/(?<=[.!?])\s+/)) {
    if ((cur + ' ' + sentence).length > MAX_SEG && cur) { out.push(cur.trim()); cur = ''; }
    cur += ' ' + sentence;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function segmentsFromText(text: string, prefix = '¶'): Segment[] {
  const out: Segment[] = []; let n = 0;
  for (const p of splitParagraphs(text)) for (const c of chunk(p)) out.push({ ref: `${prefix}${++n}`, text: c });
  return out;
}

export async function segmentsFromPdf(buf: Uint8Array): Promise<Segment[]> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(buf);
  const { text } = await extractText(pdf, { mergePages: false });
  const out: Segment[] = [];
  (text as string[]).forEach((page, i) => {
    const paras = splitParagraphs(page);
    if (!paras.length) return;
    let k = 0;
    for (const p of paras) for (const c of chunk(p)) out.push({ ref: `p.${i + 1} ¶${++k}`, text: c });
  });
  return out;
}

export async function segmentsFromDocx(buf: Uint8Array): Promise<Segment[]> {
  const mammoth = await import('mammoth');
  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(buf) });
  return segmentsFromText(value);
}
