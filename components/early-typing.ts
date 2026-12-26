import { type RefObject, useEffectEvent, useLayoutEffect } from "react";

/**
 * Hands over what someone typed before the page's code had started. The server's page shows first,
 * and React doesn't report typing from that time: the box's state stays empty, and its next render
 * clears the box. For a box whose `value` is state; one with a `defaultValue` keeps its own text.
 * A layout effect, so it runs before anything can render the box again.
 */
export function useEarlyTyping(box: RefObject<HTMLInputElement | null>, value: string, take: (typed: string) => void) {
  const takeEarly = useEffectEvent(() => {
    const typed = box.current?.value;
    if (typed !== undefined && typed !== value) take(typed);
  });
  useLayoutEffect(() => takeEarly(), []);
}
