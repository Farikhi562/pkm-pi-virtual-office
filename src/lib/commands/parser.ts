export interface ParsedCommand { words: string[]; flags: Record<string, string | true>; raw: string }

export class ParseError extends Error {}

/** Splits a command line into tokens, honouring "double" and 'single' quotes and backslash escapes. */
export function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = '', quote: '"' | "'" | null = null, has = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '\\' && i + 1 < input.length && (quote ? input[i + 1] === quote || input[i + 1] === '\\' : true)) { cur += input[++i]; has = true; continue; }
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += ch; has = true;
  }
  if (quote) throw new ParseError(`Unclosed ${quote} quote.`);
  if (has) out.push(cur);
  return out;
}

export function parseCommand(input: string): ParsedCommand {
  const raw = input.trim();
  if (!raw) throw new ParseError('Type a command. Try /help');
  if (!raw.startsWith('/')) throw new ParseError('Commands start with "/". Try /help');
  const tokens = tokenize(raw.slice(1));
  const words: string[] = []; const flags: Record<string, string | true> = {};
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith('--') && t.length > 2) {
      const eq = t.indexOf('=');
      if (eq > 0) { flags[t.slice(2, eq).toLowerCase()] = t.slice(eq + 1); continue; }
      const name = t.slice(2).toLowerCase();
      const next = tokens[i + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[name] = next; i++; } else flags[name] = true;
    } else words.push(t);
  }
  return { words, flags, raw };
}
