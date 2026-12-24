import ICAL from "ical.js";
import { wallClockToInstant } from "@/lib/zone-clock";

/**
 * Time zones a calendar feed names but doesn't define (no VTIMEZONE). ical.js would read their
 * times as having no zone, so a day skipped or moved in UTC, a UTC last day and an end in another
 * zone all missed. Registered here with the app's own zone data (Intl) instead, they behave like
 * the zones a feed does define.
 */

type Component = InstanceType<typeof ICAL.Component>;

/** Outlook's names for the zones a school here or a relative's calendar may use (Unicode CLDR windowsZones). */
const WINDOWS_ZONES: Record<string, string> = {
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles",
  "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago",
  "Canada Central Standard Time": "America/Regina",
  "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indiana/Indianapolis",
  "Atlantic Standard Time": "America/Halifax",
  "Newfoundland Standard Time": "America/St_Johns",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "GTB Standard Time": "Europe/Bucharest",
  "FLE Standard Time": "Europe/Kiev",
  "India Standard Time": "Asia/Calcutta",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland",
};

function intlZone(tzid: string): string | null {
  const zone = WINDOWS_ZONES[tzid] ?? tzid;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

const DAY_MS = 86_400_000;
/** Shorter than any two clock changes are apart, so equal offsets at both ends mean none inside. */
const BLOCK_DAYS = 10;

class IntlTimezone extends ICAL.Timezone {
  /** Seconds from UTC through each block of days, or null where the clocks change in it. */
  private blocks = new Map<number, number | null>();

  constructor(
    tzid: string,
    private readonly zone: string,
  ) {
    super({ tzid });
  }

  /** ical.js asks this for every conversion and comparison: seconds from UTC at a clock time here. */
  override utcOffset(t: { year: number; month: number; day: number; hour: number; minute: number; second: number }): number {
    const wall = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
    const block = Math.floor(wall / (BLOCK_DAYS * DAY_MS));
    let offset = this.blocks.get(block);
    if (offset === undefined) {
      const start = this.offsetAt(block * BLOCK_DAYS * DAY_MS);
      offset = start === this.offsetAt((block + 1) * BLOCK_DAYS * DAY_MS) ? start : null;
      this.blocks.set(block, offset);
    }
    return offset ?? this.offsetAt(wall);
  }

  private offsetAt(wall: number): number {
    const d = new Date(wall);
    const at = wallClockToInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), this.zone);
    return (wall - at.getTime()) / 1000;
  }
}

/** Registers every zone the events name that isn't known yet; the caller resets the registry. */
export function registerNamedZones(events: Component[]): void {
  const unknown = new Set<string>();
  for (const event of events) {
    for (const property of event.getAllProperties()) {
      const tzid = property.getParameter("tzid");
      if (typeof tzid !== "string" || unknown.has(tzid) || ICAL.TimezoneService.has(tzid)) continue;
      const zone = intlZone(tzid);
      if (zone) ICAL.TimezoneService.register(new IntlTimezone(tzid, zone), tzid);
      else unknown.add(tzid);
    }
  }
}
