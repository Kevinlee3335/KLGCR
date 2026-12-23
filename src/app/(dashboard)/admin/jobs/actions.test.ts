import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),requireRole:vi.fn(),requireSuperAdmin:vi.fn(),revalidatePath:vi.fn()}));
vi.mock("next/cache",()=>({revalidatePath:mocks.revalidatePath}));
vi.mock("next/navigation",()=>({redirect:(path:string)=>{throw new Error(path)}}));
vi.mock("@/lib/auth",()=>({requireRole:mocks.requireRole,requireSuperAdmin:mocks.requireSuperAdmin}));
vi.mock("@/lib/supabase/server",()=>({createClient:vi.fn(async()=>({rpc:mocks.rpc,from:mocks.from}))}));
vi.mock("@/lib/app-notifications",()=>({createAppNotifications:vi.fn()}));
import {saveJobAppointment,superAdminUpdateJob} from "./actions";

function form(status:string,reason:string) {
  const data=new FormData();
  data.set("status",status);
  data.set("reason",reason);
  return data;
}

describe("Super Admin job KIV",()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue({});
    mocks.requireRole.mockResolvedValue({id:"admin-id"});
    mocks.rpc.mockResolvedValue({error:null});
  });
  it.each(["kiv","resume_kiv"])("uses authorized audited RPC for %s and revalidates related views",async(status)=>{
    await expect(superAdminUpdateJob("job-id",form(status,"Management decision"))).rejects.toThrow("/admin/jobs/job-id?superAdminUpdated=1");
    expect(mocks.requireSuperAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("super_admin_update_maintenance_job",{p_job:"job-id",p_status:status,p_reason:"Management decision",p_review_at:null});
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/complaints");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/staff/tasks");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/complaints/[id]","page");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/daily-tasks");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/reports");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/staff/material-request");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/utmspace","layout");
  });
  it("rejects blank reasons without writing",async()=>{
    await expect(superAdminUpdateJob("job-id",form("kiv"," "))).rejects.toThrow(/\/admin\/jobs\/job-id\?error=/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("fails closed for callers without Super Admin access",async()=>{
    mocks.requireSuperAdmin.mockRejectedValue(new Error("Access denied"));
    await expect(superAdminUpdateJob("job-id",form("kiv","Hold"))).rejects.toThrow("Access denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("reports an RPC error rather than success",async()=>{
    mocks.rpc.mockResolvedValue({error:{message:"Job already on hold"}});
    await expect(superAdminUpdateJob("job-id",form("kiv","Hold"))).rejects.toThrow("error=Job%20already%20on%20hold");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
  it("rejects a stale appointment form while the job is held before attempting any write",async()=>{
    const builder={select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn()};
    builder.select.mockReturnValue(builder);
    builder.eq.mockReturnValue(builder);
    builder.maybeSingle.mockResolvedValue({data:{complaint_id:"c-id",assigned_to:"staff-id",status:"kiv"},error:null});
    mocks.from.mockReturnValue(builder);
    const data=new FormData();
    data.set("appointmentDate","2026-12-23");
    data.set("appointmentTime","09:30");
    data.set("remarks","Old form retained in a tab");
    await expect(saveJobAppointment("job-id",null,data)).rejects.toThrow("error=Resume%20KIV%20before%20changing%20the%20appointment.");
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith("maintenance_jobs");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

});
