import { getNotificationPreference, type NotificationFrequency } from './state';

export type ProactiveNoticeKind = 'urgent' | 'daily' | 'weekly';

export function shouldSendProactive(frequency: NotificationFrequency, kind: ProactiveNoticeKind) {
  if (frequency === 'off') return false;
  if (frequency === 'urgent') return kind === 'urgent';
  if (frequency === 'weekly') return kind === 'urgent' || kind === 'weekly';
  return true;
}

export async function sendProactive(memberId: string, text: string, key: string, link: string, kind: ProactiveNoticeKind) {
  const preference = await getNotificationPreference(memberId);
  if (!shouldSendProactive(preference.frequency, kind)) return 'suppressed';
  const { tellMember } = await import('@/lib/channels/deliver');
  return tellMember(memberId, text, key, link, { telegram: preference.telegram });
}
