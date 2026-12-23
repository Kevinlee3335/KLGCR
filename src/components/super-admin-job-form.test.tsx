import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SuperAdminJobForm } from './super-admin-job-form';

it('requires the date only for checkout deferral and allows rescheduling the saved date', () => {
 render(<SuperAdminJobForm action={vi.fn()} status="in_progress" checkoutDate="2026-12-15"/>);
 expect(screen.queryByLabelText('Check-out date *')).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('Change status'), {target:{value:'waiting_checkout'}});
 expect(screen.getByLabelText(/Check-out date/)).toBeRequired();
 expect(screen.getByLabelText(/Check-out date/)).toHaveValue('2026-12-15');
 expect(screen.queryByLabelText(/Next monitoring review/)).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('Change status'), {target:{value:'under_monitoring'}});
 expect(screen.queryByLabelText(/Check-out date/)).not.toBeInTheDocument();
 expect(screen.getByLabelText(/Next monitoring review/)).toBeRequired();
});

it.each(["assigned", "in_progress", "pending_material", "under_monitoring", "waiting_checkout"])("supports KIV for open %s jobs with a reason and no date", status => {
 render(<SuperAdminJobForm action={vi.fn()} status={status}/>);
 const select = screen.getByLabelText('Change status');
 expect(screen.getByRole("option", { name: "KIV – On Hold" })).toHaveValue("kiv");
 fireEvent.change(select, { target: { value: "kiv" } });
 const reason = screen.getByLabelText('Reason / work update');
 expect(reason).toBeRequired();
 expect(reason).toHaveAttribute("minlength", "3");
 expect(screen.queryByLabelText(/Check-out date/)).not.toBeInTheDocument();
 expect(screen.queryByLabelText(/Next monitoring review/)).not.toBeInTheDocument();
});

it.each(["completed", "cancelled"])("does not put terminal %s jobs directly on hold", status => {
 render(<SuperAdminJobForm action={vi.fn()} status={status}/>);
 expect(screen.queryByRole("option", { name: "KIV – On Hold" })).not.toBeInTheDocument();
});

it("resumes the authoritative previous status without requiring another date", () => {
 render(<SuperAdminJobForm action={vi.fn()} status="kiv" kivPreviousStatus="pending_material"/>);
 expect(screen.getByRole("option", { name: "Resume Work · Pending Material" })).toHaveValue("resume_kiv");
 expect(screen.queryByRole("option", { name: "Completed" })).not.toBeInTheDocument();
 fireEvent.change(screen.getByLabelText("Change status"), {target:{value:"resume_kiv"}});
 expect(screen.getByLabelText("Reason / work update")).toBeRequired();
 expect(screen.queryByLabelText(/Next monitoring review/)).not.toBeInTheDocument();
 expect(screen.queryByLabelText(/Check-out date/)).not.toBeInTheDocument();
});
