import { Suspense } from "react";
import { redirect } from "next/navigation";
import { PageSkeleton } from "@/components/student/PageSkeleton";
import { getCurrentStudent } from "@/lib/session";
import { getProgram } from "@/lib/programs";
import { AppSidebar, type SidebarItem } from "@/components/student/AppSidebar";
import { logout } from "./actions";

// Seven sections: on a phone the four `primary` ones sit in the tab bar and the
// rest are one tap away under "More".
const STUDENT_NAV: SidebarItem[] = [
  { href: "/dashboard", label: "Dashboard", shortLabel: "Home", icon: "home", exact: true, primary: true },
  { href: "/dashboard/algorithms", label: "Algorithms", shortLabel: "Code", icon: "code", primary: true },
  { href: "/dashboard/leaderboard", label: "Leaderboard", shortLabel: "Ranks", icon: "trophy", primary: true },
  { href: "/dashboard/arenapets", label: "ArenaPets", shortLabel: "Pets", icon: "paw" },
  { href: "/dashboard/bug-reports", label: "Bug Reports", shortLabel: "Bugs", icon: "bug" },
  { href: "/dashboard/inco", label: "INCO", icon: "message" },
  { href: "/dashboard/profile", label: "My Profile", shortLabel: "Profile", icon: "user", primary: true },
];

// Second line of defense behind proxy.ts: every server render under the
// student dashboard/quiz area re-checks the session before touching any data.
export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  const student = await getCurrentStudent();
  if (!student) {
    redirect("/login");
  }

  // Cached per render (see getProgram) - the dashboard page reads the same row.
  const program = student.programId ? await getProgram(student.programId) : null;

  return (
    <div className="sa-shell">
      <AppSidebar
        homeHref="/dashboard"
        items={STUDENT_NAV}
        userName={`${student.firstName} ${student.lastName}`}
        userDetail={program?.name ?? null}
        logoutAction={logout}
        bottomNav
      />
      <main className="sa-main">
        {/* Plain Suspense instead of a loading.tsx: on a full page load it still
          streams the shell + skeleton first, but on client-side navigation the
          boundary is already revealed, so React keeps the current page until the
          next one is ready instead of flashing the skeleton - and skips the 300ms
          minimum React imposes after a fallback is shown. NavigationProgress
          (root layout) gives the click feedback. */}
        <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
      </main>
    </div>
  );
}
