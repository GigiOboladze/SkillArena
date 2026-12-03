"use client";

import { SegmentError } from "@/components/ui/SegmentError";

// Keeps the staff sidebar / bottom nav on screen when an admin page throws.
export default function AdminError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SegmentError {...props} homeHref="/admin" homeLabel="Back to overview" />;
}
