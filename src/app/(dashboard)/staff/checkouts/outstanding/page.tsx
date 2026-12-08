import {Suspense} from 'react';
import {AppShell} from '@/components/app-shell';
import {CheckoutOutstanding,type OutstandingQuery} from '@/components/checkout-outstanding';
import {requireRole} from '@/lib/auth';

export default async function Page({searchParams}:{searchParams:Promise<OutstandingQuery>}){
 const [profile,query]=await Promise.all([requireRole(['maintenance_staff','cleaner']),searchParams]);
 return <AppShell profile={profile} title="Check-out Rooms · Outstanding"><Suspense fallback={<p role="status">Loading your outstanding rooms…</p>}><CheckoutOutstanding profile={profile} query={query}/></Suspense></AppShell>;
}
