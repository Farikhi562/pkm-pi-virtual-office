import { describe, expect, it } from 'vitest';
import { documentQualityProblems, hasDocumentCreationInstructions, hasDocumentPlaceholders } from '@/lib/exec/documentQuality';
import { markdownToDocx } from '@/lib/exec/docx';
import { validatePlanReferences, type PlanStepLike } from '@/lib/exec/planValidation';

const step = (id: string, tool: string, input: Record<string, any> = {}): PlanStepLike => ({ id, tool, input });

describe('execution plan output contracts', () => {
  it('resolves stale media and draft references by producer type after unrelated steps are inserted', () => {
    const result = validatePlanReferences([
      step('report', 'project.report'),
      step('notes', 'team.notes'),
      step('compose', 'social.compose', { use: ['report', 'notes'] }),
      step('image', 'media.image', { fromStep: 'notes' }),
      step('verify', 'media.verify', { fromStep: 'image' }),
      step('draft', 'social.draft', { fromStep: 'notes', mediaFromStep: 'notes', format: 'post' }),
    ]);

    expect(result.errors).toEqual([]);
    expect(result.steps[3].input.fromStep).toBe('compose');
    expect(result.steps[5].input).toMatchObject({ fromStep: 'compose', mediaFromStep: 'image' });
  });

  it('rejects a poster plan without social.compose before any tool runs', () => {
    const result = validatePlanReferences([step('image', 'media.image', { title: 'Poster PKM', points: ['Satu', 'Dua'] })]);
    expect(result.errors.join(' ')).toMatch(/no earlier compatible output/);
  });

  it('rejects media drafts without a matching verification step or with the wrong media format', () => {
    const unverified = validatePlanReferences([
      step('compose', 'social.compose'), step('image', 'media.image', { fromStep: 'compose' }),
      step('draft', 'social.draft', { fromStep: 'compose', mediaFromStep: 'image', format: 'post' }),
    ]);
    expect(unverified.errors.join(' ')).toMatch(/no earlier media.verify/);

    const wrongFormat = validatePlanReferences([
      step('compose', 'social.compose'), step('video', 'media.video', { fromStep: 'compose' }),
      step('verify', 'media.verify', { fromStep: 'video' }),
      step('draft', 'social.draft', { fromStep: 'compose', mediaFromStep: 'video', format: 'post' }),
    ]);
    expect(wrongFormat.errors.join(' ')).toMatch(/requires media.image/);
  });
});

describe('document final-content quality', () => {
  const body = `# Laporan Kegiatan\n\n## Kondisi\n\nTim menyusun laporan kegiatan bersama mitra berdasarkan catatan yang tersedia. Informasi yang belum tersedia ditandai sebagai belum tercatat dan tidak dianggap sebagai bukti bahwa kegiatan tidak dilakukan. Bagian ini menjelaskan tujuan, hasil, tindak lanjut, pembagian tugas, risiko, dan rekomendasi berdasarkan data. Setiap kesimpulan dibatasi oleh sumber yang tersedia dan dapat diperiksa kembali oleh tim.\n\n## Tindak lanjut\n\nKoordinator meninjau catatan dan melengkapi bukti yang relevan.`;

  it('detects instructions telling the reader to create the Word document manually', () => {
    expect(hasDocumentCreationInstructions('Salin teks ini ke Word lalu simpan file sendiri.')).toBe(true);
    expect(hasDocumentCreationInstructions('Pengguna masih perlu membuat file Word sendiri.')).toBe(true);
  });

  it('rejects placeholders and manual file-creation directions in extracted final content', () => {
    expect(hasDocumentPlaceholders(`${body}\n\n[ISI NAMA MITRA]`)).toBe(true);
    const problems = documentQualityProblems({ text: `${body}\n\nSalin teks ini ke Word lalu simpan sebagai file DOCX sendiri.`, format: 'md', title: 'Laporan Kegiatan', requiredHeadings: ['Laporan Kegiatan', 'Kondisi', 'Tindak lanjut'], headingsFound: ['Laporan Kegiatan', 'Kondisi', 'Tindak lanjut'] });
    expect(problems.join(' ')).toMatch(/manually/);
  });

  it('opens a generated DOCX and verifies extracted title, headings, readability, and final content', async () => {
    const title = 'Laporan Kegiatan';
    const markdown = `# ${title}\n\n## Kondisi\n\nTim menyusun laporan kegiatan bersama mitra berdasarkan catatan yang tersedia. Informasi yang belum tersedia ditandai sebagai belum tercatat dan tidak dianggap sebagai bukti bahwa kegiatan tidak dilakukan. Bagian ini menjelaskan tujuan, hasil, tindak lanjut, pembagian tugas, risiko, dan rekomendasi berdasarkan data. Setiap kesimpulan dibatasi oleh sumber yang tersedia dan dapat diperiksa kembali oleh tim. Tim juga mencatat pertanyaan yang belum terjawab, jadwal peninjauan berikutnya, serta pihak yang bertanggung jawab mengonfirmasi setiap informasi tambahan sebelum laporan digunakan.\n\n## Tindak lanjut\n\nKoordinator meninjau catatan dan melengkapi bukti yang relevan.`;
    const bytes = await markdownToDocx(markdown, title);
    expect(bytes[0]).toBe(0x50); expect(bytes[1]).toBe(0x4b);
    const mammoth = await import('mammoth');
    const extracted = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    const html = (await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })).value;
    const headingsFound = [...html.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/g)].map((match) => match[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim());
    expect(documentQualityProblems({ text: extracted, format: 'docx', title, requiredHeadings: [title, 'Kondisi', 'Tindak lanjut'], headingsFound })).toEqual([]);
  });
});
