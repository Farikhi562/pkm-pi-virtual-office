import { officeSnapshot } from '@/lib/services/office';
import { OfficeClient } from '@/components/office/OfficeClient';

export const dynamic = 'force-dynamic';
export default async function OfficePage() {
  const snap = JSON.parse(JSON.stringify(await officeSnapshot()));
  return <OfficeClient initial={snap} />;
}
