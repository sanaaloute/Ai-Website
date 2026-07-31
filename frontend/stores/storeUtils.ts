/** Shared helpers for the workspace zustand stores. */

export type StateUpdater<T> = T | ((prev: T) => T);

/** Applies a React-style setState updater (value or updater function). */
export function resolveUpdater<T>(prev: T, value: StateUpdater<T>): T {
  return typeof value === 'function' ? (value as (prev: T) => T)(prev) : value;
}
