import { describe, expect, it } from 'vitest';
import { detectProjectUpdate, extractMentionedBusinessName, isCasualChat } from '@/lib/capture/projectUpdate';

function extractionOf(text: string) {
  const d = detectProjectUpdate(text);
  expect(d?.kind).toBe('project_update');
  return d && d.kind === 'project_update' ? d.extraction : (null as any);
}

describe('project update intent detection (informal Indonesian)', () => {
  it('recognises partner progress without inventing unknown details', () => {
    const e = extractionOf('Mitraku udh ketemu warung cirebonan.');
    expect(e.category).toBe('perkembangan_mitra');
    expect(e.categoryLabel).toBe('Perkembangan mitra');
    expect(e.facts).toBe('Mitra telah menemukan Warung Cirebonan.');
    expect(e.mentionedName).toBe('Warung Cirebonan');
    expect(e.officialPartnerName).toBeNull();
    expect(e.ownerName).toBeNull();
    expect(e.location).toBeNull();
    expect(e.cooperationStatus).toBeNull();
    expect(e.dateText).toBeNull();
  });

  it('recognises everyday project updates and plans', () => {
    expect(extractionOf('Besok kami mau wawancara mitra.').category).toBe('kegiatan_proyek');
    expect(extractionOf('Besok kami mau wawancara mitra.').dateText).toBe('besok');
    expect(extractionOf('Hari ini sudah survei lokasi.').category).toBe('kegiatan_proyek');
    expect(extractionOf('Mitra setuju bekerja sama.').category).toBe('perkembangan_mitra');
    expect(extractionOf('Mitra setuju bekerja sama.').cooperationStatus).toBe('setuju bekerja sama');
    expect(extractionOf('Kami sudah mendapatkan data observasi.').category).toBe('kegiatan_proyek');
    expect(extractionOf('Proposal bab 1 sudah selesai.').category).toBe('proposal');
    expect(extractionOf('Proposal bab 1 sudah selesai.').status).toBe('selesai');
    expect(extractionOf('Kemarin sudah rapat sama dosen.').category).toBe('kegiatan_proyek');
    expect(extractionOf('Kemarin sudah rapat sama dosen.').dateText).toBe('kemarin');
  });

  it('recognises project decisions', () => {
    const a = extractionOf('Kita jadi pakai panel akustik serabut kelapa.');
    expect(a.category).toBe('keputusan_proyek');
    expect(a.decision).toMatch(/panel akustik serabut kelapa/i);
    expect(extractionOf('Tim sepakat pakai metode ini.').category).toBe('keputusan_proyek');
    const c = extractionOf('Mitra memilih jadwal pertemuan hari Jumat.');
    expect(c.category).toBe('keputusan_proyek');
    expect(c.dateText).toBe('Hari Jumat');
  });

  it('recognises new partner information and task updates', () => {
    expect(extractionOf('Ada calon mitra baru.').category).toBe('informasi_mitra');
    const found = extractionOf('Kami menemukan warung Cirebonan.');
    expect(found.category).toBe('informasi_mitra');
    expect(found.mentionedName).toBe('Warung Cirebonan');
    expect(found.officialPartnerName).toBeNull();
    const owner = extractionOf('Pemilik warung bersedia menjadi mitra.');
    expect(owner.category).toBe('informasi_mitra');
    expect(owner.mentionedName).toBeNull();
    expect(owner.ownerName).toBeNull();

    const design = extractionOf('Fawwaz sudah menyelesaikan desain.');
    expect(design.category).toBe('update_tugas');
    expect(design.personName).toBe('Fawwaz');
    expect(design.taskObject).toBe('Desain');
    const doc = extractionOf('Dokumen sudah dikirim.');
    expect(doc.category).toBe('update_tugas');
    expect(doc.status).toBe('terkirim');
    const interview = extractionOf('Wawancara masih menunggu konfirmasi.');
    expect(interview.category).toBe('update_tugas');
    expect(interview.status).toBe('menunggu konfirmasi');
  });

  it('handles typos and informal spelling variants', () => {
    for (const text of [
      'mitraku udah ketemu warung cirebonan',
      'mitraku uda ketemu warung cirebonan',
      'mitraku udh nemu warung cirebonan',
      'kmrn sudah rapat sama dosen',
      'bsok kami mo wawancara mitra',
    ]) {
      const d = detectProjectUpdate(text);
      expect(d?.kind, text).toBe('project_update');
    }
  });

  it('does not capture greetings, small talk, help or general requests', () => {
    expect(detectProjectUpdate('Halo.')?.kind).toBe('chat');
    expect(detectProjectUpdate('Halo, apa kabar?')?.kind).toBe('chat');
    expect(detectProjectUpdate('Bisa bantu gue?')?.kind).toBe('chat');
    expect(detectProjectUpdate('makasih ya')?.kind).toBe('chat');
    expect(isCasualChat('Halo, apa kabar?')).toBe(true);
    expect(detectProjectUpdate('Buatkan laporan progres proposal')).toBeNull();
    expect(detectProjectUpdate('Gimana cara pakai aplikasi?')).toBeNull();
    expect(detectProjectUpdate('/status')).toBeNull();
    expect(detectProjectUpdate('tadi beli kardus 150rb')).toBeNull();
  });

  it('asks for a short clarification on vague project-related messages', () => {
    for (const text of ['aku ada info soal mitra nih', 'mitraku ada update', 'ada kabar baru nih', 'aku mau lapor']) {
      const d = detectProjectUpdate(text);
      expect(d?.kind, text).toBe('ambiguous');
      if (d?.kind === 'ambiguous') expect(d.reply).toMatch(/Maksudnya|belum ada yang aku catat/i);
    }
  });

  it('extracts business names without swallowing verbs or conjunctions', () => {
    expect(extractMentionedBusinessName('mitraku udh ketemu warung cirebonan')).toBe('Warung Cirebonan');
    expect(extractMentionedBusinessName('Warung Cirebonan ok, ketemu lagi')).toBe('Warung Cirebonan');
    expect(extractMentionedBusinessName('Pemilik warung bersedia menjadi mitra')).toBeNull();
    expect(extractMentionedBusinessName('Kami menemukan warung Cirebonan.')).toBe('Warung Cirebonan');
  });
});
