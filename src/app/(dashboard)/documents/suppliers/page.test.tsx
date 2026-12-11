import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SupplierFolders from './page';

const { loadCounts } = vi.hoisted(() => ({ loadCounts: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireRole: async () => ({role:'management_viewer'}) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/supplier-mail/queries', () => ({ loadSupplierFolderCounts: loadCounts }));
vi.mock('@/components/app-shell', () => ({ AppShell: ({children}: {children:ReactNode}) => <main>{children}</main> }));

const companies = [{id:'mfe',name:'MFE'}, {id:'new-supplier',name:'New Supplier'}];
afterEach(cleanup);

it('shows counts in the correct supplier folder and zeros for a new supplier', async () => {
  loadCounts.mockResolvedValueOnce({ companies, counts:{mfe:{Quotation:1,Invoice:27}} });
  render(await SupplierFolders());
  expect(screen.getByRole('link', {name:'Invoice 27 documents'})).toHaveAttribute('href','/documents/suppliers/mfe?folder=Invoice');
  expect(screen.getByRole('link', {name:'Quotation 1 document'})).toBeInTheDocument();
  expect(screen.getByRole('link', {name:'Invoice 0 documents'})).toHaveAttribute('href','/documents/suppliers/new-supplier?folder=Invoice');
});

it('keeps folders accessible and marks counts unavailable when the count request fails', async () => {
  loadCounts.mockResolvedValueOnce({companies, counts:null});
  render(await SupplierFolders());
  expect(screen.getByRole('alert')).toHaveTextContent('Folder counts are temporarily unavailable.');
  expect(screen.getAllByRole('link', {name:/^Invoice/})).toHaveLength(2);
  expect(screen.queryByText('0 documents')).toBeNull();
});
