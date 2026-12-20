const DOCUMENT_CREATION_INSTRUCTIONS = [
  /\b(?:salin|copy|tempel|paste)\b[\s\S]{0,100}\b(?:ke|into|to)\s*(?:microsoft\s*)?word\b/i,
  /\b(?:pengguna|user|anda|you)\b[\s\S]{0,60}\b(?:masih\s+)?(?:perlu|harus|must|need(?:s)?\s+to)\b[\s\S]{0,100}\b(?:membuat|buat|create|menyimpan|simpan|save)\b[\s\S]{0,100}\b(?:file|dokumen|document|word|docx)\b/i,
  /\b(?:buat|membuat|create|simpan|menyimpan|save)\b[\s\S]{0,60}\b(?:file|dokumen|document)\b[\s\S]{0,50}\b(?:sendiri|yourself|secara\s+manual|manually)\b/i,
];

const PLACEHOLDERS = [
  /\b(?:TODO|TBD|TBC|Lorem ipsum)\b/i,
  /\{\{[^}\n]{1,100}\}\}/,
  /\[(?:isi|nama|tanggal|nomor|placeholder|todo|tbd|masukkan|lengkapi)\b[^\]]*\]/i,
  /<\s*(?:isi|nama|tanggal|nomor|placeholder|your\s+[^>]+)\s*>/i,
];

export function hasDocumentCreationInstructions(text: string): boolean {
  return DOCUMENT_CREATION_INSTRUCTIONS.some((pattern) => pattern.test(text));
}

export function hasDocumentPlaceholders(text: string): boolean {
  return PLACEHOLDERS.some((pattern) => pattern.test(text));
}

export function documentQualityProblems(input: {
  text: string;
  format: 'docx' | 'pdf' | 'md';
  title?: string;
  requiredHeadings?: string[];
  headingsFound?: string[];
}): string[] {
  const { text, format, title, requiredHeadings = [], headingsFound = [] } = input;
  const problems: string[] = [];
  const visible = text.replace(/\s+/g, ' ').trim();
  const words = visible ? visible.split(' ').filter(Boolean) : [];
  const alphaNumeric = (visible.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const replacementChars = (text.match(/\uFFFD/g) ?? []).length;

  if (words.length < 80) problems.push(`only ${words.length} words`);
  if (visible.length < 300) problems.push('extracted content is too short to read as a finished document');
  if (new Set(words.map((word) => word.toLocaleLowerCase())).size < 25) problems.push('content has too little distinct readable text');
  if (alphaNumeric / Math.max(1, visible.length) < 0.45) problems.push('extracted content is not sufficiently readable');
  if (replacementChars > 2) problems.push('extracted content contains unreadable replacement characters');
  if (hasDocumentPlaceholders(text)) problems.push('content contains an unfinished placeholder');
  if (hasDocumentCreationInstructions(text)) problems.push('content instructs the user to create or save the Word document manually');

  const normalize = (value: string) => value.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  if (!requiredHeadings.length) problems.push('document has no recorded required headings');
  const missing = requiredHeadings.filter((heading) => {
    if (format === 'pdf') return !normalize(text).includes(normalize(heading).slice(0, 40));
    return !headingsFound.some((found) => normalize(found) === normalize(heading));
  });
  if (missing.length) problems.push(`missing heading(s): ${missing.slice(0, 5).join(' | ')}`);
  if (title && !normalize(text).includes(normalize(title))) problems.push('document title is missing from extracted content');
  if (format !== 'pdf' && title && !headingsFound.some((heading) => normalize(heading) === normalize(title))) problems.push('document title is not formatted as a heading');

  return problems;
}
