import Image from "next/image";
import { DirectPageLink } from "@/components/direct-page-link";
import { SummaryRefresh } from "@/components/checkout-summary-refresh";
import { requireRole } from "@/lib/auth";
import { PortalNavigation } from "./portal-navigation";
import "./portal.css";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";
export const metadata = {
  title: "UTMSPACE Portal · Block A & B",
  robots: { index: false, follow: false },
};

export default async function Layout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(["utmspace_viewer"]);
  const date = new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "2-digit", month: "short", year: "numeric" }).format(new Date());
  return <div className="utm-portal">
    <aside className="utm-sidebar">
      <div className="utm-brand">
        <Image src="/klg-logo.svg" width={224} height={48} alt="KLG Campus Residence" priority />
        <div>UTMSPACE</div>
      </div>
      <PortalNavigation />
      <div className="utm-account">
        <strong>{profile.username.toUpperCase()}</strong>
        <span>Read-only access</span>
        <DirectPageLink href="/account">Change Password</DirectPageLink>
        <form method="post" action="/utmspace/logout" style={{marginTop:12}}><button className="button secondary full" type="submit">Sign out</button></form>
      </div>
    </aside>
    <main className="utm-main">
      <header className="utm-header">
        <div><span>KLG Campus Residence</span><strong>UTMSPACE Portal</strong></div>
        <div className="utm-header-right"><time>{date}</time><span className="utm-scope">Block A &amp; B only</span></div>
      </header>
      <div className="utm-content">
        <SummaryRefresh automaticOnly />
        {children}
      </div>
    </main>
  </div>;
}
