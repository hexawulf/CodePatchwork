/**
 * Demo mode switch. True only while the signed-out /demo workspace is mounted. Kept in its own
 * tiny module so shared code (apiRequest, toasts, the snippet editor) can check it without
 * pulling the demo fixtures into the main bundle.
 */

export const DEMO_READ_ONLY_MESSAGE = "Demo is read-only. Sign in to save your own snippets.";

let active = false;

export function isDemoMode(): boolean {
  return active;
}

export function setDemoMode(value: boolean): void {
  active = value;
}
