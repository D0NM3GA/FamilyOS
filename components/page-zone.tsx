import { HouseholdZoneProvider } from "@/components/household-zone";
import { processZone } from "@/lib/household-zone";

/**
 * The household's zone for one page's client components, sent with the page's own data. The app
 * layout isn't drawn again when a link is followed, so in a tab that was open while the zone
 * changed, its zone is the old one and a dose at 8:00 AM would show hours off. Every page with a
 * client component that uses the zone is wrapped in this (lib/household-zone-guard.test.ts).
 */
export function PageZone({ children }: { children: React.ReactNode }) {
  return <HouseholdZoneProvider zone={processZone()}>{children}</HouseholdZoneProvider>;
}
