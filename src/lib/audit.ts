import { db, schema } from '@/db';
import { publish } from './events';

export async function logActivity(actorType: 'member' | 'agent' | 'system', actorId: string | null, action: string, detail = '') {
  const [row] = await db.insert(schema.activityLogs).values({ actorType, actorId, action, detail: detail.slice(0, 2000) }).returning();
  publish({ type: 'activity', actorType, actorId, action, detail: row.detail, at: row.createdAt.toISOString() });
  return row;
}

export async function notify(memberId: string | null | undefined, message: string, link?: string) {
  if (!memberId) return;
  await db.insert(schema.notifications).values({ memberId, message, link });
}
