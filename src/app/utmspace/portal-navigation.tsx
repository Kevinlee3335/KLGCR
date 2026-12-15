"use client";

import { usePathname } from "next/navigation";
import { Gauge, Wrench, DoorOpen, ClipboardCheck } from "lucide-react";
import { isUtmspaceCheckoutReference } from "@/lib/utmspace-access";
import { DirectPageLink } from "@/components/direct-page-link";

const pages = [
  { href: "/utmspace", title: "Dashboard", Icon: Gauge },
  { href: "/utmspace/jobs", title: "Maintenance Jobs", Icon: Wrench },
  { href: "/utmspace/checkouts", title: "Check-out Rooms", Icon: DoorOpen },
  { href: "/utmspace/summary", title: "Room Summary Status", Icon: ClipboardCheck },
];

export function PortalNavigation() {
  const path = usePathname();
  return <nav className="utm-nav" aria-label="UTMSPACE navigation">
    {pages.map(({href, title, Icon}) => <DirectPageLink key={href} href={href} aria-current={path === href || (href === "/utmspace" && (path === "/utmspace/activity" || path === "/utmspace/defect")) || (href === "/utmspace/checkouts" && path.startsWith(href+"/") && isUtmspaceCheckoutReference(path.slice(href.length+1))) ? "page" : undefined}><Icon size={18} aria-hidden="true" /><span>{title}</span></DirectPageLink>)}
  </nav>;
}
