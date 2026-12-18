import type {SupabaseClient} from "@supabase/supabase-js";
import {describe, expect, it, vi} from "vitest";
import {loadCheckoutProgressPage} from "./checkout-progress.server";

const filters = {block: "A", status: "rectification", room: "A526"};

function dbWithResponses(responses: Array<{data: unknown; error: unknown}>) {
  const queries: Array<{select: ReturnType<typeof vi.fn>; eq: ReturnType<typeof vi.fn>; like: ReturnType<typeof vi.fn>; range: ReturnType<typeof vi.fn>}> = [];
  const db = {from: vi.fn(() => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      like: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue(responses[queries.length]),
    };
    queries.push(query);
    return query;
  })};
  return {db: db as unknown as SupabaseClient, queries};
}

describe("Admin progress date loading", () => {
  it("loads the real chronology for filtered and paginated rooms", async () => {
    const row = {id: "room", reinspection_reports: [{report_at: "2026-12-16T01:00:00Z", previous_ready_at: null}], current_round_completed_at: "2026-12-18T01:00:00Z"};
    const {db, queries} = dbWithResponses([{data: [row], error: null}]);
    const result = await loadCheckoutProgressPage(db, filters, 2);
    expect(queries[0].select).toHaveBeenCalledWith(expect.stringContaining("reinspection_reports,current_round_completed_at"));
    expect(queries[0].eq).toHaveBeenCalledWith("block_code", "A");
    expect(queries[0].eq).toHaveBeenCalledWith("progress_status", "rectification");
    expect(queries[0].like).toHaveBeenCalledWith("search_room", "%A526%");
    expect(queries[0].range).toHaveBeenCalledWith(50, 100);
    expect(result.rows).toEqual([row]);
    expect(result.paginated).toBe(true);
  });

  it("retains existing reinspection chronology if only the current completion column is missing", async () => {
    const row = {id: "room", created_at: "2026-12-03T01:00:00Z", reinspection_reports: [{report_at:"2026-12-16T01:00:00Z",previous_ready_at:"2026-12-12T01:00:00Z"}]};
    const {db, queries} = dbWithResponses([
      {data:null,error:{code:"PGRST204",message:"Could not find the current_round_completed_at column"}},
      {data:[row],error:null},
    ]);
    const result = await loadCheckoutProgressPage(db, filters, 1);
    expect(queries).toHaveLength(2);
    expect(queries[1].select).toHaveBeenCalledWith(expect.stringContaining("reinspection_reports"));
    expect(queries[1].select).toHaveBeenCalledWith(expect.not.stringContaining("current_round_completed_at"));
    expect(result.rows).toEqual([row]);
    expect(result.error).toBeNull();
  });

  it("retains the previous paginated view only if the report column is missing", async () => {
    const row = {id: "room", created_at: "2026-12-03T01:00:00Z"};
    const {db, queries} = dbWithResponses([
      {data: null, error: {code: "42703", message: "column checkout_room_progress.reinspection_reports does not exist"}},
      {data: [row], error: null},
    ]);
    const result = await loadCheckoutProgressPage(db, filters, 1);
    expect(queries).toHaveLength(2);
    expect(queries[1].select).toHaveBeenCalledWith(expect.not.stringContaining("reinspection_reports"));
    expect(queries[1].eq).toHaveBeenCalledWith("block_code", "A");
    expect(result.rows).toEqual([row]);
    expect(result.error).toBeNull();
  });

  it("does not hide an unrelated query failure", async () => {
    const error = {code: "42703", message: "column progress_status does not exist"};
    const {db, queries} = dbWithResponses([{data: null, error}]);
    const result = await loadCheckoutProgressPage(db, filters, 1);
    expect(queries).toHaveLength(1);
    expect(result.error).toBe(error);
  });
});
