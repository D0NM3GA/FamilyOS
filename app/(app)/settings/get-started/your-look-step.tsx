"use client";

import { useRouter } from "next/navigation";
import { LookChooser } from "@/components/look-sheet";

/** The guided setup's "Your look": Continue saves the look being tried on, then goes on. */
export function YourLookStep({ next, footer }: { next: string; footer: React.ReactNode }) {
  const router = useRouter();
  return <LookChooser footer={footer} onSaved={() => router.push(next)} />;
}
