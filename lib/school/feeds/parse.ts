import ICAL from "ical.js";

/**
 * iCalendar feed → event occurrences inside a window (Phase 18.5). Pure: text in, rows
 * out. The rules came out of Fable's scope reviews:
 * - A recurring series is iterated from its own DTSTART (starting the iterator at the
 *   window would shift rules whose day is implied by DTSTART), skipping occurrences
 *   before the window and stopping after it, with a step cap so a daily rule from 2010
 *   can't spin.
 * - Overrides (RECURRENCE-ID) are resolved through the master; cancelled ones are skipped.
 * - A TZID the feed doesn't define (no VTIMEZONE) is registered from Intl's zones first
 *   (./zones.ts). Truly floating times, and zones nobody knows, use the household's zone.
 * - All-day events are stored as UTC midnight of their date, end exclusive.
 * - One malformed series is skipped, never the whole feed.
 * - A whole feed gets a step budget too, and a rule repeating more than daily (every hour,
 *   minute or second) is skipped: a school calendar has none, and a 2 MB feed of them could
 *   keep the server busy for minutes (2026-11-11 review).
 */

export type FeedEvent = {
  occurrenceKey: string;
  uid: string;
  title: string;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
};

export type ExpandOptions = { from: Date; to: Date; fallbackZone: string; maxEvents?: number; maxSteps?: number; maxTotalSteps?: number };

const SUB_DAILY = new Set(["SECONDLY", "MINUTELY", "HOURLY"]);
/** Whether a series repeats more often than daily (see the notes above). */
function repeatsSubDaily(c: Component): boolean {
  return c.getAllProperties("rrule").some((p) => {
    const freq = (p.getFirstValue() as { freq?: unknown } | null)?.freq;
    return typeof freq === "string" && SUB_DAILY.has(freq.toUpperCase());
  });
}

type Component = InstanceType<typeof ICAL.Component>;
type Time = InstanceType<typeof ICAL.Time>;

// Phase 49: shared with lib/household-zone.ts; re-exported for the calendar and school queries.
export { wallClockToInstant } from "@/lib/zone-clock";
import { wallClockToInstant } from "@/lib/zone-clock";
import { registerNamedZones } from "./zones";

const MAX_TEXT = 200;

function toInstant(t: Time, fallbackZone: string): { at: Date; allDay: boolean } {
  if (t.isDate) return { at: new Date(Date.UTC(t.year, t.month - 1, t.day)), allDay: true };
  if (t.zone && t.zone.tzid !== "floating") return { at: t.toJSDate(), allDay: false };
  return { at: wallClockToInstant(t.year, t.month, t.day, t.hour, t.minute, t.second, fallbackZone), allDay: false };
}

const DAY_MS = 86_400_000;
/** The clock time as if it were UTC: at most a day from the real instant, and no conversion needed. */
const roughly = (t: Time) => Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);

/**
 * Whether an occurrence can be passed over without working out its instant: it ended days before
 * the window, and nothing in the feed moves it. An old series has thousands of these.
 */
function longPast(event: InstanceType<typeof ICAL.Event>, exceptions: Component[], from: number): (t: Time) => boolean {
  // "This and all later ones" changes follow on from their day, so then every one is looked at.
  if (exceptions.some((e) => e.getFirstProperty("recurrence-id")?.getParameter("range"))) return () => false;
  const movedDays = new Set(
    exceptions.flatMap((e) => {
      const day = Math.floor(roughly(e.getFirstPropertyValue("recurrence-id") as Time) / DAY_MS);
      return [day - 1, day, day + 1];
    }),
  );
  const cutoff = from - 2 * DAY_MS - Math.max(event.duration.toSeconds(), 0) * 1000;
  return (t) => roughly(t) < cutoff && !movedDays.has(Math.floor(roughly(t) / DAY_MS));
}

const isCancelled = (c: Component) => String(c.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";
const text = (c: Component, name: string): string | null => {
  const v = c.getFirstPropertyValue(name);
  // Control characters (a stray NUL makes Postgres reject the whole refresh) are dropped.
  const s = typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
  return s ? s.slice(0, MAX_TEXT) : null;
};

export function expandFeed(ics: string, opts: ExpandOptions): { events: FeedEvent[]; truncated: boolean } {
  const maxEvents = opts.maxEvents ?? 5000;
  const maxSteps = opts.maxSteps ?? 20_000;
  const maxTotalSteps = opts.maxTotalSteps ?? 200_000;
  let totalSteps = 0;
  const from = opts.from.getTime();
  const to = opts.to.getTime();
  const out = new Map<string, FeedEvent>();
  let truncated = false;

  const calendar = new ICAL.Component(ICAL.parse(ics));
  // The timezone registry is process-wide: register this feed's zones, and always clear
  // them afterwards so one feed's definitions can't leak into another's.
  try {
    for (const vtz of calendar.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(vtz);
    registerNamedZones(calendar.getAllSubcomponents("vevent"));

    const masters = new Map<string, Component>();
    const exceptions = new Map<string, Component[]>();
    const standalone: Component[] = [];
    const duplicateUids = new Set<string>();
    for (const vevent of calendar.getAllSubcomponents("vevent")) {
      const uid = text(vevent, "uid");
      if (!uid) {
        standalone.push(vevent);
        continue;
      }
      if (vevent.hasProperty("recurrence-id")) exceptions.set(uid, [...(exceptions.get(uid) ?? []), vevent]);
      else if (masters.has(uid)) {
        // Some school systems reuse one UID for every day of a multi-day event. Keep them
        // all as one-offs (their start makes each key unique) instead of losing all but one.
        const earlier = masters.get(uid)!;
        const recurs = (c: Component) => c.hasProperty("rrule") || c.hasProperty("rdate");
        if (!recurs(earlier) && !recurs(vevent)) {
          standalone.push(vevent);
          if (!standalone.includes(earlier)) standalone.push(earlier);
          masters.delete(uid);
          duplicateUids.add(uid);
        } else masters.set(uid, vevent);
      } else if (duplicateUids.has(uid)) standalone.push(vevent);
      else masters.set(uid, vevent);
    }
    // An override whose master isn't in the feed is just a one-off event.
    for (const [uid, list] of exceptions) if (!masters.has(uid)) standalone.push(...list);

    const add = (uid: string, item: Component, start: Time, end: Time) => {
      if (isCancelled(item)) return;
      const s = toInstant(start, opts.fallbackZone);
      const e = toInstant(end, opts.fallbackZone);
      const startMs = s.at.getTime();
      // An all-day event whose end equals its start (non-compliant, but common) still
      // lasts its day; otherwise it would vanish on the morning it happens.
      const endMs = s.allDay && e.at.getTime() <= startMs ? startMs + 86_400_000 : Math.max(e.at.getTime(), startMs);
      // Overlaps the window: ends are exclusive, so an all-day event ending at the window's
      // first midnight is outside it.
      if (startMs > to || (startMs < from && endMs <= from)) return;
      if (out.size >= maxEvents) {
        truncated = true;
        return;
      }
      const key = `${uid}|${s.at.toISOString()}`;
      out.set(key, {
        occurrenceKey: key,
        uid,
        title: text(item, "summary") ?? "(no title)",
        location: text(item, "location"),
        startsAt: s.at,
        endsAt: new Date(endMs),
        allDay: s.allDay,
      });
    };

    for (const [uid, master] of masters) {
      try {
        if (isCancelled(master)) continue;
        if (repeatsSubDaily(master)) {
          truncated = true;
          continue;
        }
        const event = new ICAL.Event(master, { exceptions: exceptions.get(uid) ?? [] });
        if (!event.isRecurring()) {
          add(uid, master, event.startDate, event.endDate);
          continue;
        }
        const isLongPast = longPast(event, exceptions.get(uid) ?? [], from);
        const iterator = event.iterator();
        let steps = 0;
        for (let next = iterator.next(); next; next = iterator.next()) {
          if (++steps > maxSteps || ++totalSteps > maxTotalSteps) {
            truncated = true;
            break;
          }
          if (isLongPast(next)) continue;
          if (toInstant(next, opts.fallbackZone).at.getTime() > to) break;
          const details = event.getOccurrenceDetails(next);
          add(uid, details.item.component, details.startDate, details.endDate);
          if (out.size >= maxEvents) break;
        }
      } catch {
        // A series ical.js can't expand (an impossible rule, a broken date) is skipped.
      }
    }
    for (const vevent of standalone) {
      try {
        const event = new ICAL.Event(vevent);
        add(text(vevent, "uid") ?? `${text(vevent, "summary")}|${vevent.getFirstPropertyValue("dtstart")}`, vevent, event.startDate, event.endDate);
      } catch {
        // Skip one broken event, keep the rest.
      }
    }
  } finally {
    ICAL.TimezoneService.reset();
  }

  return { events: [...out.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()), truncated };
}
