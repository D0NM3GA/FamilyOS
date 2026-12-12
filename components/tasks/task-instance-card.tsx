"use client";

import { useLook } from "@/components/look";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { Check, Undo2, CloudRain, Minus } from "lucide-react";
import { MoreMenu } from "@/components/more-menu";
import { btn, menuItem } from "@/components/styles";
import { formatRelative } from "@/lib/format";
import { useHouseholdZone } from "@/components/household-zone";
import { AwayTime } from "@/components/away-time";
import { useReportMilestone, useReportUndo } from "./milestone-toast";
import { useRewardWords } from "@/components/family-look";
import { rewardCount } from "@/lib/reward-words";
import { StatusPill } from "@/components/status-pill";
import type { WorkItem } from "@/lib/work-items/types";
import { canDoChore, canSkipChore, canUndoChore, canUndoDose } from "@/lib/tasks/permissions";
import { SelectBox, useSelection } from "@/components/selection";

// Not imported from lib/people.ts's fullName: that module's top-level `import { prisma }`
// pulls the whole Postgres/pg dependency chain (Node built-ins like `tls`) into this
// client bundle the moment any export from it is used here, which Turbopack can't bundle
// for the browser. Same trivial logic, kept local instead.
function fullName(p: { firstName: string; lastName?: string | null }) {
  return p.lastName ? `${p.firstName} ${p.lastName}` : p.firstName;
}

/**
 * Deliberately narrower than the full TaskInstance/Person Prisma rows — this file is a
 * client component, so every field on this type ships to the browser in the page's HTML.
 * Callers (app/(app)/chores/page.tsx, app/(app)/meds/page.tsx) must map down to exactly
 * this shape rather than passing a raw query result, which would leak assignee/completer
 * PII (pinHash, email, phone, notes) that used to never leave the server before this card
 * went client-side.
 */
export type Instance = {
  id: string;
  dueDate: Date;
  status: "PENDING" | "DONE" | "SKIPPED";
  completedAt: Date | null;
  definition: { title: string; points: number };
  assignedTo: { id: string; firstName: string; lastName: string | null } | null;
  completedBy: { id: string; firstName: string } | null;
  /** Phase 70c: ticked, waiting for a grown-up's check before its stickers. */
  awaitingCheck?: boolean;
};

const BURST_COLORS = [
  "bg-brand",
  "bg-amber-400",
  "bg-emerald-500",
  "bg-sky-500",
  "bg-brand-hover",
  "bg-amber-300",
  "bg-emerald-400",
  "bg-sky-400",
];

/**
 * A one-shot celebratory particle burst on completion — pure CSS (the `burst-particle`
 * keyframe lives in globals.css), no animation library needed. `motion-reduce:hidden`
 * belt-and-suspenders with globals.css's broader prefers-reduced-motion block. Rendered as
 * a sibling of (not inside) the fading content wrapper below — nesting it inside would
 * mean the fade-out on a disappearing card dims the burst from its very first frame.
 */
function Burst() {
  return (
    <span className="pointer-events-none absolute left-7 top-1/2 -translate-y-1/2 motion-reduce:hidden">
      {BURST_COLORS.map((color, i) => {
        const angle = (i / BURST_COLORS.length) * 2 * Math.PI + Math.PI / 10;
        const distance = 32 + (i % 3) * 8;
        const tx = Math.round(Math.cos(angle) * distance);
        const ty = Math.round(Math.sin(angle) * distance);
        const size = i % 2 === 0 ? "h-2 w-2" : "h-1.5 w-1.5";
        return (
          <span
            key={i}
            style={{ "--tx": `${tx}px`, "--ty": `${ty}px`, animationDelay: `${i * 15}ms` } as React.CSSProperties}
            className={`absolute left-0 top-0 ${size} rounded-full ${color} animate-[burst-particle_750ms_ease-out_forwards]`}
          />
        );
      })}
    </span>
  );
}

/**
 * Shared by every task-engine domain's board (Chores, Meds, ...) — `onComplete`/`onUndo`
 * are passed in as props (each domain's own server action) rather than imported directly,
 * so this component never silently calls the wrong domain's action just because it lives
 * in a shared location now.
 *
 * Only the overdue/upcoming boards drop a completed instance from view (their queries are
 * PENDING-only — see lib/tasks/queries.ts); today's board keeps DONE instances in place.
 * `disappearsOnComplete` tells the card whether to play an optimistic exit fade to bridge
 * the gap until the server round-trip actually removes it, versus just transitioning color
 * in place for a card that's staying put.
 */
export function TaskInstanceCard({
  instance,
  viewerId,
  viewerIsAdult,
  onComplete,
  onUndo,
  onReassign,
  reassignCandidates,
  onSkip,
  onUnskip,
  skipLabel = "Skip",
  claimable = false,
  weatherNote,
  showDate = true,
  timeLabel,
  subtitle,
  disappearsOnComplete = false,
  foldsWhenDone = false,
  index = 0,
  size = "normal",
  completeLabel = "Done",
  quietDone = false,
  pill,
  moves,
  onMove,
  selectable = false,
  notYet = false,
  undoAdultsOnly = false,
}: {
  instance: Instance;
  viewerId: string;
  viewerIsAdult: boolean;
  /**
   * Chores' completeInstance returns `{ milestone }` (see lib/tasks/milestones.ts); Meds'
   * still returns plain `void`, which satisfies this widened type unchanged — a domain
   * that never returns a milestone just never triggers the extra celebration below.
   */
  onComplete: (instanceId: string) => Promise<void | { milestone?: number | null; waiting?: boolean; already?: string }>;
  onUndo: (instanceId: string) => Promise<void>;
  /** Meds: only a grown-up may undo (lib/tasks/permissions.ts canUndoDose). */
  undoAdultsOnly?: boolean;
  /** Adult-only "cheap swap" — reassign a still-PENDING instance to someone else. Omitted
   * entirely by Meds' board; only rendered here when both this AND reassignCandidates are
   * given, so a domain that doesn't pass them gets no UI for it, not a broken one. */
  onReassign?: (instanceId: string, newAssigneeId: string) => Promise<void>;
  reassignCandidates?: { id: string; firstName: string }[];
  /** Grown-ups' "Skip" ("Missed" once it's past due) and its undo (lib/tasks/skip.ts). */
  onSkip?: (instanceId: string) => Promise<void>;
  onUnskip?: (instanceId: string) => Promise<void>;
  /** "Missed" on the overdue board, "Skip" for one still to come. */
  skipLabel?: "Skip" | "Missed";
  /** Chores: anyone, kids included, can do an "Anyone" one (and earns its stickers). Never meds. */
  claimable?: boolean;
  /** A short precomputed flag string (e.g. "Rain Likely · 80%") — like `timeLabel`, always
   * computed server-side and passed as a plain string, never derived in here. */
  weatherNote?: string | null;
  showDate?: boolean;
  /**
   * The dueDate's time-of-day (e.g. "8:00 AM"), for multi-dose (meds) instances where the
   * exact time — not just the day — distinguishes one card from another. Must be
   * precomputed server-side (see lib/format.ts's formatTimeOfDay) and passed as a plain
   * string, never formatted in here: this is a client component, so formatting a Date's
   * time-of-day locally would run once on the server (Node's timezone) and again on
   * hydration (the browser's), risking a mismatch. Combined with `showDate`'s relative
   * label when both are given (e.g. "Yesterday · 8:00 AM"), shown alone otherwise.
   */
  timeLabel?: string | null;
  /** Optional line under the title — e.g. a medication's dosage/instructions. */
  subtitle?: string | null;
  disappearsOnComplete?: boolean;
  /** Home's Today: a done card moves under the collapsed "✓ done", so its Undo goes with it. */
  foldsWhenDone?: boolean;
  /** Staggers this card's entrance on page load — see docs/BUILD.md Design pass v2. */
  index?: number;
  /**
   * Phase 19.5 "Big buttons" view: larger text and a chunky sticker button, and the
   * assignee's name is dropped (it's always "my" list there).
   */
  size?: "normal" | "big";
  /** For what isn't due yet: Done stays reachable, without competing with what is. */
  quietDone?: boolean;
  /** The complete button's label, e.g. "Done!" for chores or "Taken" for meds. */
  completeLabel?: string;
  /**
   * Phase 59.1a: the chore's status pill (lib/work-items/chore.ts), worked out on the server.
   * Chores passes it outside Big buttons; Meds and Home pass none, so their cards are unchanged.
   */
  pill?: WorkItem<Instance["status"]>;
  /** Phase 59.2b: where a grown-up may move this chore (lib/tasks/move.ts), worked out on the server. */
  moves?: { tomorrow: boolean; today: boolean; back: boolean };
  onMove?: (instanceId: string, to: "today" | "tomorrow" | "back") => Promise<{ moved: boolean }>;
  /** Phase 59.3: shows a tick box while the board is selecting (components/selection.tsx). */
  selectable?: boolean;
  /** Phase 60: can't be done yet (Meds' Upcoming: a dose is taken from its day on), so no complete button. */
  notYet?: boolean;
}) {
  const reward = useRewardWords();
  const big = size === "big";
  const zone = useHouseholdZone();
  const [optimisticStatus, setOptimisticStatus] = useOptimistic(instance.status);
  const [isPending, startTransition] = useTransition();
  const [celebrating, setCelebrating] = useState(false);
  const { celebrate: celebrateLook } = useLook();
  // Set only when onComplete's result actually reports one (Meds' plain-void action never
  // does) — a bigger, longer second wave layered on top of the always-instant 650ms burst
  // below, once the server round-trip confirms a milestone was actually crossed.
  const [milestoneHit, setMilestoneHit] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // Meds: someone else marked it first ("Already given by Mom at 8:02 AM").
  const [already, setAlready] = useState<string | null>(null);
  // Phase 70c: this tick waits for a grown-up's check, so it isn't celebrated as paid.
  const [waitingNow, setWaitingNow] = useState(false);
  const waiting = optimisticStatus === "DONE" && (waitingNow || instance.awaitingCheck === true);
  const [moveRefused, setMoveRefused] = useState(false);
  const reportMilestone = useReportMilestone();
  const reportUndo = useReportUndo();

  // Derived, not separate state: exiting is exactly "this board drops completed instances
  // AND we're (optimistically) done or skipped" — ties it to optimisticStatus so a failed action
  // reverting the status also reverts the fade, instead of leaving the card stuck invisible.
  const exiting = disappearsOnComplete && optimisticStatus !== "PENDING";

  const who = { id: viewerId, adult: viewerIsAdult };
  const canComplete = !notYet && optimisticStatus === "PENDING" && canDoChore(who, { assignedToId: instance.assignedTo?.id ?? null }, claimable);
  const mayUndo = (completedById: string | null) => (undoAdultsOnly ? canUndoDose(who) : canUndoChore(who, { completedById }));
  const canUndo = optimisticStatus === "DONE" && mayUndo(instance.completedBy?.id ?? null);
  const others = (reassignCandidates ?? []).filter((m) => m.id !== instance.assignedTo?.id);
  const canReassign = Boolean(onReassign) && others.length > 0 && viewerIsAdult && optimisticStatus === "PENDING";
  const canSkip = Boolean(onSkip) && canSkipChore(who) && optimisticStatus === "PENDING";
  // With a pill, Skip lives in the pill and the ⋯ keeps only Give to, so nothing is offered twice.
  const skipInMenu = canSkip && !pill;
  // While the board is selecting, the card's own buttons step aside so a stray tap can't finish it.
  const selection = useSelection();
  const picking = selectable && Boolean(selection?.active);
  const canMove = Boolean(onMove && moves && optimisticStatus === "PENDING" && (moves.tomorrow || moves.today || moves.back));
  const canUnskip = Boolean(onUnskip) && canSkipChore(who) && optimisticStatus === "SKIPPED";

  // Skipping takes away the menu the focus was in, so it moves on to the Undo that replaces it.
  const undoButton = useRef<HTMLButtonElement>(null);
  const focusUndo = useRef(false);
  useEffect(() => {
    if (canUnskip && focusUndo.current) undoButton.current?.focus();
    focusUndo.current = false;
  }, [canUnskip]);

  function handleComplete() {
    setFailed(false);
    setAlready(null);
    setCelebrating(true);
    setTimeout(() => setCelebrating(false), 650);
    startTransition(async () => {
      setOptimisticStatus("DONE");
      let result: Awaited<ReturnType<typeof onComplete>>;
      try {
        result = await onComplete(instance.id);
      } catch (err) {
        // A stale card (the dose or chore changed underneath it) shouldn't take the whole
        // page down to the error boundary: the optimistic DONE reverts, and the card says so
        // instead of having celebrated a save that didn't happen.
        console.error("[task-card] complete failed", err);
        setCelebrating(false);
        setFailed(true);
        return;
      }
      if (result && typeof result === "object" && result.already) {
        setCelebrating(false);
        setAlready(result.already);
        return;
      }
      // A card that's about to leave the list (or fold away) hands its Undo to the board's bar,
      // which stays long enough to reach.
      if ((disappearsOnComplete || foldsWhenDone) && mayUndo(viewerId)) {
        reportUndo?.({ title: instance.definition.title, undo: () => onUndo(instance.id) });
      }
      if (result && typeof result === "object" && result.waiting) {
        setWaitingNow(true);
        return;
      }
      // After the save, unlike the burst: the look says "done" only when it is.
      celebrateLook();
      const milestone = result && typeof result === "object" ? result.milestone : null;
      if (milestone) {
        // Both fire: the in-place badge below covers the common case (a card that stays
        // mounted — Today, or any non-disappearing board); reportMilestone covers
        // disappearsOnComplete boards, where this card is often gone before its own state
        // ever paints — see components/tasks/milestone-toast.tsx.
        setMilestoneHit(milestone);
        reportMilestone(milestone);
        setCelebrating(true); // a second, longer wave on top of the click-time burst above
        setTimeout(() => {
          setCelebrating(false);
          setMilestoneHit(null);
        }, 3000);
      }
    });
  }

  function handleUndo() {
    setFailed(false);
    setWaitingNow(false);
    startTransition(async () => {
      setOptimisticStatus("PENDING");
      try {
        await (optimisticStatus === "SKIPPED" ? onUnskip!(instance.id) : onUndo(instance.id));
      } catch (err) {
        // Same as complete: a stale card reverts instead of taking the page down.
        console.error("[task-card] undo failed", err);
        setFailed(true);
      }
    });
  }

  function handleSkip() {
    setFailed(false);
    focusUndo.current = true;
    startTransition(async () => {
      setOptimisticStatus("SKIPPED");
      try {
        await onSkip!(instance.id);
      } catch (err) {
        console.error("[task-card] skip failed", err);
        setFailed(true);
        return;
      }
      // Missed on Overdue leaves the list like Done does: the board's bar keeps its Undo.
      if (disappearsOnComplete && onUnskip) reportUndo?.({ title: instance.definition.title, verb: "marked missed", undo: () => onUnskip(instance.id) });
    });
  }

  function handleReassign(newAssigneeId: string) {
    if (!newAssigneeId || !onReassign) return;
    setFailed(false);
    startTransition(async () => {
      try {
        await onReassign(instance.id, newAssigneeId);
      } catch (err) {
        console.error("[task-card] reassign failed", err);
        setFailed(true);
      }
    });
  }

  function handlePick(to: Instance["status"]) {
    if (to === "DONE") handleComplete();
    else if (to === "SKIPPED" && onSkip) handleSkip();
    else if (to === "PENDING" && (optimisticStatus !== "SKIPPED" || onUnskip)) handleUndo();
  }
  const pillLook = pill && !big ? pill.looks[optimisticStatus] : undefined;

  function handleMove(to: "today" | "tomorrow" | "back") {
    setFailed(false);
    setMoveRefused(false);
    startTransition(async () => {
      try {
        const { moved } = await onMove!(instance.id, to);
        if (!moved) setMoveRefused(true);
        // Tomorrow is out of sight (a closed fold, or another day): say so, with a way back.
        else if (to === "tomorrow") reportUndo?.({ title: instance.definition.title, verb: "moved to tomorrow", undo: async () => {
            if (!(await onMove!(instance.id, "back")).moved) throw new Error("move back refused");
          } });
      } catch (err) {
        console.error("[task-card] move failed", err);
        setFailed(true);
      }
    });
  }

  const dateLabel = [showDate ? formatRelative(instance.dueDate, zone) : null, timeLabel]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      className="relative animate-in fade-in slide-in-from-left-6 fill-mode-backwards duration-400"
      style={{ animationDelay: `${index * 45}ms` }}
    >
      {celebrating && <Burst />}

      <div
        className={`flex flex-wrap items-center gap-x-3 gap-y-2 bg-card shadow-sm ring-1 ring-border transition-all duration-300 ${
          big ? "rounded-2xl p-4" : "rounded-lg p-3"
        } ${
          exiting ? "scale-95 opacity-0" : "scale-100 opacity-100"
        } ${celebrating ? "animate-[pop_500ms_ease-out]" : ""}`}
      >
        {selectable && optimisticStatus === "PENDING" && <SelectBox id={instance.id} label={instance.definition.title} />}
        <span
          className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white transition-colors duration-300 ${
            big ? "size-11 text-base" : "size-8 text-xs"
          } ${
            optimisticStatus === "DONE" ? "bg-emerald-600" : optimisticStatus === "SKIPPED" ? "bg-stone-400 dark:bg-stone-600" : "bg-stone-700"
          }`}
        >
          {optimisticStatus === "DONE" ? (
            <Check size={14} className="animate-in zoom-in duration-300" />
          ) : optimisticStatus === "SKIPPED" ? (
            <Minus size={14} aria-label="Skipped" />
          ) : (
            instance.assignedTo?.firstName.slice(0, 1).toUpperCase() ?? "?"
          )}
        </span>

        {/* Wide enough for a real title: on a phone the buttons wrap under it instead of
            squeezing it to "Empty th…". */}
        <div className="min-w-0 flex-1 basis-40">
          <p className={`flex items-center text-foreground ${big ? "text-lg font-bold" : "text-sm font-medium"}`}>
            {/* Only the title gives way: a long one mustn't clip the points beside it. */}
            <span className="min-w-0 truncate">{instance.definition.title}</span>
            {milestoneHit ? (
              <span className="ml-2 shrink-0 animate-in zoom-in rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-white duration-300">
                {milestoneHit}th chore!
              </span>
            ) : (
              instance.definition.points > 0 && (
                <span
                  title={rewardCount(instance.definition.points, reward)}
                  className="ml-2 shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                >
                  +{instance.definition.points} ⭐
                </span>
              )
            )}
            {weatherNote && (
              <span
                title={weatherNote}
                className="ml-2 inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
              >
                <CloudRain size={10} />
                {weatherNote}
              </span>
            )}
          </p>
          <p className={`truncate text-muted-foreground ${big ? "text-sm" : "text-xs"}`}>
            {big
              ? [dateLabel, subtitle].filter(Boolean).join(" · ")
              : `${instance.assignedTo ? fullName(instance.assignedTo) : claimable ? "Anyone: grab it!" : "Unassigned"}${dateLabel ? ` · ${dateLabel}` : ""}${subtitle ? ` · ${subtitle}` : ""}`}
            {!big && optimisticStatus === "DONE" && instance.completedBy
              ? ` · done by ${instance.completedBy.firstName}`
              : ""}
            {!big && optimisticStatus === "SKIPPED" ? ` · skipped${instance.completedBy ? ` by ${instance.completedBy.firstName}` : ""}` : ""}
          </p>
          {/* Phase 49.5: a dose time away from home, home first and then where you are. */}
          {timeLabel && <AwayTime at={instance.dueDate} line className={`text-muted-foreground ${big ? "text-sm" : "text-xs"}`} />}
        </div>

        {waiting && (
          <p role="status" className={`basis-full font-bold text-amber-700 dark:text-amber-300 ${big ? "text-sm" : "text-xs"}`}>
            Waiting for a grown-up&apos;s check
          </p>
        )}
        {already && (
          <p role="alert" className={`basis-full font-bold text-amber-700 dark:text-amber-300 ${big ? "text-sm" : "text-xs"}`}>
            {already}
          </p>
        )}
        {failed && (
          <p role="alert" className="basis-full text-xs font-bold text-destructive">
            Couldn&apos;t save that. Check your connection and try again.
          </p>
        )}
        {moveRefused && (
          <p role="alert" className="basis-full text-xs font-bold text-destructive">
            That day&apos;s taken now, or the chore changed. The board is up to date.
          </p>
        )}

        {!picking && (pillLook || canReassign || skipInMenu || canMove || canComplete || canUndo || canUnskip) && (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {pill && pillLook && (
              // One change at a time: "Undo" waits until the server has the completion it undoes.
              <StatusPill look={pillLook} options={pill.options[optimisticStatus]} busy={isPending} title={instance.definition.title} onPick={handlePick} />
            )}
            {(canReassign || skipInMenu || canMove) && (
              <MoreMenu label={`More for ${instance.definition.title}`} big={big}>
                {canMove && moves!.today && (
                  <button type="button" onClick={() => handleMove("today")} className={menuItem}>
                    Move to today
                  </button>
                )}
                {canMove && moves!.tomorrow && (
                  <button type="button" onClick={() => handleMove("tomorrow")} className={menuItem}>
                    Move to tomorrow
                  </button>
                )}
                {canMove && moves!.back && (
                  <button type="button" onClick={() => handleMove("back")} className={menuItem}>
                    Move back
                  </button>
                )}
                {skipInMenu && (
                  <button type="button" onClick={handleSkip} title={`Nobody does this one: no ${reward.many}`} className={menuItem}>
                    {skipLabel}
                  </button>
                )}
                {canReassign &&
                  others.map((m) => (
                    <button key={m.id} type="button" onClick={() => handleReassign(m.id)} className={menuItem}>
                      Give to {m.firstName}
                    </button>
                  ))}
              </MoreMenu>
            )}
            {canComplete && (
              <button
                type="button"
                onClick={handleComplete}
                className={
                  big
                    ? "min-h-14 shrink-0 rounded-2xl border-2 border-ink bg-lime px-5 text-base font-extrabold text-ink shadow-[3px_3px_0_var(--ink)] transition hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-none"
                    : quietDone
                      ? `${btn} shrink-0`
                      : "ui-btn ui-btn-primary min-h-11 shrink-0 rounded-xl bg-brand px-4 text-sm font-bold text-on-brand transition hover:-translate-y-0.5 hover:scale-105 hover:rotate-2 hover:bg-brand-hover hover:shadow-md active:translate-y-0 active:scale-100 active:rotate-0 sm:min-h-9"
                }
              >
                {completeLabel}
              </button>
            )}
            {(canUndo || canUnskip) && (
              <button
                type="button"
                ref={undoButton}
                onClick={handleUndo}
                title="Undo"
                aria-label="Undo"
                className={`inline-flex shrink-0 items-center justify-center rounded-xl text-muted-foreground ring-1 ring-border transition hover:bg-muted hover:text-foreground ${big ? "size-14" : "size-11 sm:size-9"}`}
              >
                <Undo2 size={big ? 20 : 16} />
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
