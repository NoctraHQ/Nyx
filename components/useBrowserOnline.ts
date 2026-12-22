"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

const getSnapshot = () => navigator.onLine !== false;
// Server render and first paint assume online; the client corrects at once.
const getServerSnapshot = () => true;

/**
 * Browser online/offline flag, tracked while locked too (#77). Reading
 * `navigator.onLine` makes no request, so unlike the Horizon probe it is safe
 * to follow on /unlock and /create, where an offline shell would otherwise
 * look like a working wallet. It only ever adds caution: "online" here does
 * not mean Horizon is reachable; the connectivity probe still decides that.
 */
export function useBrowserOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
