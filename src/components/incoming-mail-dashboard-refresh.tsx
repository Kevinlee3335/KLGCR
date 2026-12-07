'use client';

import {useEffect} from 'react';
import {useRouter} from 'next/navigation';
import {incomingMailEvent} from '@/lib/incoming-mail-events';

/** Refresh only the Dashboard, never a verification form with unsaved bank fields. */
export function IncomingMailDashboardRefresh() {
  const router = useRouter();
  useEffect(() => {
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      pending = true;
      if (document.visibilityState === 'hidden' || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (document.visibilityState === 'hidden') return;
        pending = false;
        router.refresh();
      }, 500);
    };
    const onReturn = () => { if (pending && document.visibilityState !== 'hidden') refresh(); };
    window.addEventListener(incomingMailEvent, refresh);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(incomingMailEvent, refresh);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [router]);
  return null;
}
