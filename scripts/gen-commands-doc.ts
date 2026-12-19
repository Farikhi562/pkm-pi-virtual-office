process.env.DATABASE_URL ??= 'postgresql://x@localhost/x';
import { commandCatalog } from '../src/lib/commands/registry';
const c = commandCatalog();
let md = '# Command reference\n\nType commands in the Command Center (Office page). `Tab` completes, `↑/↓` browses history. Arguments with spaces go in "double" or \'single\' quotes. Sensitive changes ask for confirmation: click **Confirm** or re-run with `--confirm`.\n\n| Command | What it does |\n|---|---|\n';
for (const x of c) md += `| \`${x.usage.replace(/\|/g, '\\|')}\` | ${x.summary}${x.flags.length ? ' — flags: ' + x.flags.map((f) => '`--' + f.name + '`' + (f.values ? ' (' + f.values.join(', ') + ')' : '')).join(', ') : ''} |\n`;
md += '\nAgent IDs: `product` (Nara), `operations` (Raka), `finance` (Sena), `technical` (Bima), `coordinator` (Lumi). Aliases: pm, ops, fin, tech, coord.\n';
require('fs').writeFileSync('docs/COMMANDS.md', md);
console.log(c.length, 'commands');
