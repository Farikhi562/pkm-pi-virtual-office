import 'dotenv/config';
import { seedDatabase } from '../src/lib/seed';
import { closeDb } from '../src/db';

seedDatabase().then(async () => { console.log('Seed complete (team, AI agents, proposal sections, budget rules, providers).'); await closeDb(); })
  .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
