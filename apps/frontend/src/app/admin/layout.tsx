import { PrivilegeLevel } from "@prisma/client";
import AuthCheck from "~/components/ui/authcheck";
import { AdminSidebar } from "./AdminSidebar";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthCheck privilegeLevel={PrivilegeLevel.Admin}>
      <div className="flex min-h-[calc(100dvh-var(--app-bar-height))]">
        <AdminSidebar />
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </AuthCheck>
  );
}
