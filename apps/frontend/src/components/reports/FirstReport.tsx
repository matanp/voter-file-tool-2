"use client";

import { useContext } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { StatusPanel } from "~/components/ui/status-panel";
import { hasPrivilegeFor } from "~/lib/utils";
import { NewReportMenu } from "./NewReportMenu";
import { NEW_REPORT_LINKS } from "./reportTypeLinks";

const CARD_LIMIT = 4;

/**
 * /reports before there's anything to list: the first few report types the
 * acting privilege may start, and New report for the rest. Each form's page
 * enforces real access (skills/auth-check-patterns).
 */
export function FirstReport() {
  const { actingPrivilege } = useContext(GlobalContext);
  const links = NEW_REPORT_LINKS.filter(
    (link) =>
      !link.fullPage && hasPrivilegeFor(actingPrivilege, link.minPrivilege),
  ).slice(0, CARD_LIMIT);

  if (links.length === 0) {
    return (
      <StatusPanel size="section" icon={FileText} title="No reports yet">
        Reports an Admin makes public show up here.
      </StatusPanel>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h2 className="text-center text-base font-semibold">
        Make your first report
      </h2>
      <p className="mt-1 text-center text-sm text-muted-foreground">
        Pick one to start. It shows up here while it generates.
      </p>
      <ul aria-label="Report types" className="mt-4 grid gap-2 sm:grid-cols-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="block h-full rounded-md border p-3 hover:bg-slate-50"
            >
              <span className="block text-sm font-medium">{link.title}</span>
              <span className="block text-xs text-muted-foreground">
                {link.description}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-center">
        <NewReportMenu />
      </div>
    </div>
  );
}
