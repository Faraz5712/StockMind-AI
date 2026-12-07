"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let classObserver: MutationObserver | null = null;

function getSnapshot(): boolean {
  return document.documentElement.classList.contains("animations-off");
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!classObserver) {
    classObserver = new MutationObserver(() => {
      listeners.forEach((notify) => notify());
    });
    classObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      classObserver?.disconnect();
      classObserver = null;
    }
  };
}

export function useAnimationsOff(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
