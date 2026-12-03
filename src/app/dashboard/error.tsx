"use client";

import { SegmentError } from "@/components/ui/SegmentError";

// Keeps the student sidebar / bottom nav on screen when a dashboard page throws.
export default function DashboardError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SegmentError {...props} homeHref="/dashboard" homeLabel="Back to dashboard" />;
}
