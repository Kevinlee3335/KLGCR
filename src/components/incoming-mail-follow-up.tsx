'use client';

import {useDashboardNotifications} from './notification-session';
import {incomingMailNoticeHref} from '@/lib/incoming-mail-events';
import {DashboardActionFollowUp} from './dashboard-action-follow-up';

export function IncomingMailFollowUp({userId}: {userId: string}) {
  const session = useDashboardNotifications(userId);
  const items = session?.snapshot.items.filter(item => item.type === 'incoming_email' && !item.read_at) || [];
  if (!items.length) return null;
  return <DashboardActionFollowUp title="New incoming emails"
    subtitle="Open and acknowledge emails to clear their alerts. Payment and approval tasks remain separate."
    count={items.length} href="/admin/notifications" action="Open"
    nameColumn="Email" detailColumn="Review" metaColumn="Received in system · MYT"
    items={items.map(item => ({id: item.id, name: item.title, detail: item.body, href: incomingMailNoticeHref(item),
      meta: new Date(item.created_at).toLocaleString('en-GB', {timeZone: 'Asia/Kuala_Lumpur'})}))}/>;
}
