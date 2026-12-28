import Link from "next/link";
import { backLink } from "./styles";

/**
 * The way back at the top of every page below an app's main page: one level up, named for where it
 * leads ("← Settings", "← Manage chores"), never a bare "Back". lib/back-link-guard.test.ts fails
 * when a page has none.
 */
export function BackLink({ href, className = "", children }: { href: string; className?: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={`${backLink} ${className}`}>
      <span aria-hidden className="mr-1">
        ←
      </span>
      {children}
    </Link>
  );
}
