"use client";

import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { SETUP_PATH } from "@/lib/setup-checklist";

/**
 * Phase 61: Bunson's code (the biggest client component) is fetched only when he's chatty. A
 * statically imported client component ships with the route even when it doesn't render
 * (Next's lazy-loading guide), so the layout imports this instead. No server render: he lives
 * in the corner and talks after the page is up.
 */
const Bunson = dynamic(() => import("./bunson").then((m) => m.Bunson), { ssr: false });

/** Not in the guided setup until its last page: he introduces himself just before that. */
export function LazyBunson(props: { factsUrl: string; offApps: string[] }) {
  const pathname = usePathname();
  const step = useSearchParams().get("step");
  if (pathname === SETUP_PATH && step !== "done") return null;
  return <Bunson {...props} />;
}
