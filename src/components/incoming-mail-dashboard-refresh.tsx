'use client';

import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {readDashboardMailCards} from '@/app/(dashboard)/admin/mail-card-actions';
import {affectedMailCards,incomingMailArea,incomingMailEvent,type MailCardKey} from '@/lib/incoming-mail-events';

type Cards = Partial<Record<MailCardKey, ReactNode>>;
const CardContext = createContext<Cards>({});

export function DashboardMailCard({name, children}: {name: MailCardKey; children: ReactNode}) {
  const cards = useContext(CardContext);
  return Object.hasOwn(cards, name) ? cards[name] : children;
}

export function IncomingMailDashboardRefresh({userId,children}: {userId: string; children: ReactNode}) {
  const [cards,setCards] = useState<Cards>({});
  useEffect(() => {
    setCards({});
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<MailCardKey>();
    function schedule(delay = 500) {
      if (!active || running || timer || !pending.size || document.visibilityState === 'hidden') return;
      timer = setTimeout(read, delay);
    }
    async function read() {
      timer = undefined;
      if (!active || document.visibilityState === 'hidden') return;
      const keys = [...pending];
      pending.clear();
      running = true;
      let delay = 500;
      try {
        const changed = await readDashboardMailCards(userId, keys);
        if (active) setCards(previous => ({...previous, ...changed}));
      } catch {
        // Keep the current cards on screen while the connection recovers.
        for (const key of keys) pending.add(key);
        delay = 30_000;
      } finally {
        running = false;
        schedule(delay);
      }
    }
    const onMail = (event: Event) => {
      for (const key of affectedMailCards(incomingMailArea(event))) pending.add(key);
      schedule();
    };
    const onReturn = () => schedule();
    window.addEventListener(incomingMailEvent, onMail);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener(incomingMailEvent, onMail);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [userId, children]);
  return <CardContext.Provider value={cards}>{children}</CardContext.Provider>;
}
