'use client';

import {useDashboardNotifications} from './notification-session';
import {DashboardActionFollowUp} from './dashboard-action-follow-up';

export function IncomingMailFollowUp({userId}: {userId: string}) {
  const session = useDashboardNotifications(userId);
  const items = session?.snapshot.items.filter(item => item.type === 'incoming_email' && !item.read_at) || [];
  if (!items.length) return null;
  return <DashboardActionFollowUp title="New incoming emails"
    subtitle="Recent unread email alerts. Opening an email does not verify a payment or approve a document."
    count={items.length} href="/admin/notifications" action="Open"
    nameColumn="Email" detailColumn="Review" metaColumn="Received in system · MYT"
    items={items.map(item => ({id: item.id, name: item.title, detail: item.body, href: item.href,
      meta: new Date(item.created_at).toLocaleString('en-GB', {timeZone: 'Asia/Kuala_Lumpur'})}))}/>;
}
