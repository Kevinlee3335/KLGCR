import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { profileLookupHeader } from "@/lib/supabase/session";
import { roleHome, type AppRole, type Profile } from "@/lib/types";

export const getSessionProfile = cache(async function getSessionProfile(): Promise<Profile | null> {
  const [supabase, requestHeaders] = await Promise.all([createClient(), headers()]);
  const lookup = requestHeaders.get(profileLookupHeader);
  const readProfile = (id: string) => supabase.from("profiles")
    .select("id,username,full_name,role,is_active,deleted_at,is_super_admin,profile_blocks(blocks(code,name))")
    .eq("id", id).single();

  // Overlap the RLS-protected read with Auth, keeping both checks per request.
  const [auth, prefetched] = await Promise.all([
    supabase.auth.getUser(),
    lookup ? readProfile(lookup) : null,
  ]);
  const user = auth.data.user;
  if (auth.error || !user) return null;
  const { data, error } = lookup === user.id && prefetched ? prefetched : await readProfile(user.id);
  if (error || !data || data.id !== user.id || !data.is_active || data.deleted_at) return null;
  const rows = data.profile_blocks as unknown as {blocks:{code:string;name:string}|null}[];
  return {...data, blocks: rows?.flatMap((row) => row.blocks ? [row.blocks] : [])} as Profile;
});

export async function requireRole(allowed: AppRole[]): Promise<Profile> {
  const profile = await getSessionProfile();
  if (!profile) redirect("/login");
  if (!allowed.includes(profile.role)) redirect(roleHome(profile.role));
  return profile;
}

export async function requireCheckoutInspector(): Promise<Profile> {
  const profile = await requireRole(["admin", "cleaner"]);
  if (profile.role !== "admin" && !["fadhil", "ariffin"].includes(profile.username)) redirect(roleHome(profile.role));
  return profile;
}

export async function requireSuperAdmin(): Promise<Profile> {
 const profile=await requireRole(["admin"]);
 if(!profile.is_super_admin || profile.username!=="kevinlee3335") redirect("/admin");
 return profile;
}
