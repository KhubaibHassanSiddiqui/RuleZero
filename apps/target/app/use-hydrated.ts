'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

/** False during server render and hydration, true once the browser can handle input. */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
