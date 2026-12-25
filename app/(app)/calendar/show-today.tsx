"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";

/**
 * The week is one long list on a phone, Sunday first, so by Friday today is off the bottom of the
 * screen. This scrolls to it when the week opens (<main> is what scrolls: see the (app) layout).
 * It leaves the page alone when today already starts in the top half, as in the seven columns of a
 * wide screen, when the address asks for a day (#day-...), and once someone has scrolled.
 */
export function ShowToday({ dayKey }: { dayKey: string }) {
  // Another person's week is a new address on the same page, and starts at the top again.
  const search = useSearchParams().toString();
  useEffect(() => {
    const day = document.getElementById(`day-${dayKey}`);
    const main = document.getElementById("main");
    if (!day || !main || window.location.hash || main.scrollTop > 0) return;
    const view = main.getBoundingClientRect();
    if (day.getBoundingClientRect().top > view.top + view.height / 2) day.scrollIntoView({ block: "start", behavior: "instant" });
  }, [dayKey, search]);
  return null;
}
