import { expect, it } from 'vitest';
import { dueStatus } from './record-model';

it('uses the saved schedule until its Malaysia calendar day, including an expired original date', () => {
  expect(dueStatus('2026-12-01','expired','2026-12-08','2026-12-18').label).toBe('Scheduled');
  expect(dueStatus('2026-12-01','active','2026-12-18','2026-12-18').label).toBe('Overdue');
  expect(dueStatus('2026-12-01','active','2026-12-18','2026-12-19').label).toBe('Scheduled');
  expect(dueStatus('2026-12-01','active','2026-12-20','2026-12-19').label).toBe('Overdue');
  expect(dueStatus(null,'active','2026-12-08','2026-12-18').label).toBe('Scheduled');
  expect(dueStatus('2026-12-01','completed','2026-12-20','2026-12-18').label).toBe('Completed');
  expect(dueStatus('2026-12-01','active','2026-12-08',null).label).toBe('Overdue');
  expect(dueStatus('2026-12-08','active','2026-12-08').label).toBe('Due today');
});
