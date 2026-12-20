import { describe, expect, it } from 'vitest';
import { detectIntent } from '@/lib/channels/intent';

describe('quick intent detection', () => {
  it('answers progress questions instantly', () => {
    expect(detectIntent('Bot, minggu ini kita ada perkembangan apa?')).toBe('progress');
    expect(detectIntent('progres proposal sampai mana?')).toBe('progress');
  });
  it('detects my tasks, approvals, agents and help', () => {
    expect(detectIntent('tugas gua apa aja?')).toBe('tasks');
    expect(detectIntent('ada approval yang nunggu?')).toBe('approvals');
    expect(detectIntent('agen apa aja yang bisa dipakai?')).toBe('agents');
    expect(detectIntent('bisa apa aja kamu?')).toBe('help');
    expect(detectIntent('kamu bisa apa')).toBe('help');
  });
  it('never hijacks instructions: they stay real agent jobs', () => {
    expect(detectIntent('buatkan laporan progres proposal')).toBeNull();
    expect(detectIntent('tolong rangkum perkembangan minggu ini')).toBeNull();
    expect(detectIntent('Raka, buatkan caption Instagram tentang perkembangan kegiatan')).toBeNull();
    expect(detectIntent('catat tugas baru: hubungi mitra')).toBeNull();
  });
  it('ignores slash commands, empty and very long text', () => {
    expect(detectIntent('/status')).toBeNull();
    expect(detectIntent('   ')).toBeNull();
    expect(detectIntent('progres? ' + 'x'.repeat(200))).toBeNull();
  });
});
