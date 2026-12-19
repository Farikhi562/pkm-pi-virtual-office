import { describe, expect, it } from 'vitest';
import { parseCommand, tokenize, ParseError } from '@/lib/commands/parser';

describe('command parser', () => {
  it('handles quoted arguments and flags', () => {
    const p = parseCommand('/task create --title "Prepare partner interview questions" --owner "Chantika Shinta Sonia" --priority high');
    expect(p.words).toEqual(['task', 'create']);
    expect(p.flags).toEqual({ title: 'Prepare partner interview questions', owner: 'Chantika Shinta Sonia', priority: 'high' });
  });
  it('handles positional quoted text, --key=value and boolean flags', () => {
    const p = parseCommand(`/agent ask product "Analyze our project's priorities." --new --task=TASK-001`);
    expect(p.words).toEqual(['agent', 'ask', 'product', "Analyze our project's priorities."]);
    expect(p.flags).toEqual({ new: true, task: 'TASK-001' });
  });
  it('supports single quotes and escapes', () => {
    expect(tokenize(`a 'b c' "d \\"e\\""`)).toEqual(['a', 'b c', 'd "e"']);
  });
  it('rejects unclosed quotes and non-commands', () => {
    expect(() => parseCommand('/task create --title "oops')).toThrow(ParseError);
    expect(() => parseCommand('task list')).toThrow(ParseError);
    expect(() => parseCommand('   ')).toThrow(ParseError);
  });
});
