import "@/app/arenapets.css";

/** Shared wrapper for the three ArenaPets pages (header is per page so the balance is always fresh). */
export default function ArenaPetsLayout({ children }: LayoutProps<"/dashboard/arenapets">) {
  return <div className="ap">{children}</div>;
}
