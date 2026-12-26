import { useSyncExternalStore } from "react";

/** Taller than any browser bar that comes and goes, shorter than any phone's keyboard. */
const KEYBOARD_MIN = 150;

/**
 * A phone's keyboard shrinks what's visible (the visual viewport) but not the page, so the gap
 * between the two is the keyboard. Zooming in shrinks it as well, hence the scale.
 */
export function keyboardCovers(pageHeight: number, visible: { height: number; scale: number }): boolean {
  return pageHeight - visible.height * visible.scale > KEYBOARD_MIN;
}

function subscribe(changed: () => void) {
  window.visualViewport?.addEventListener("resize", changed);
  return () => window.visualViewport?.removeEventListener("resize", changed);
}
function isOpen() {
  return !!window.visualViewport && keyboardCovers(document.documentElement.clientHeight, window.visualViewport);
}

/** True while a phone's or tablet's on-screen keyboard is open. */
export function useOnScreenKeyboard(): boolean {
  return useSyncExternalStore(subscribe, isOpen, () => false);
}
