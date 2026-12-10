'use server';

import type {ReactNode} from 'react';
import {requireRole} from '@/lib/auth';
import {mailCardKeys, type MailCardKey} from '@/lib/incoming-mail-events';
import {renderDashboardMailCard} from '@/components/dashboard-mail-cards';

export async function readDashboardMailCards(owner: string, keys: MailCardKey[]): Promise<Partial<Record<MailCardKey, ReactNode>>> {
  const profile = await requireRole(['admin']);
  if (profile.id !== owner || !Array.isArray(keys) || keys.length > mailCardKeys.length || keys.some(key => !mailCardKeys.includes(key))) {
    throw Error('Unable to refresh these Dashboard cards.');
  }
  return Object.fromEntries([...new Set(keys)].map(key => [key, renderDashboardMailCard(key, profile.id)]));
}
