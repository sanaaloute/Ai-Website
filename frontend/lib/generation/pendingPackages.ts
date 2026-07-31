/** Module-level store for packages detected during stream parsing.
 *  getPendingPackages() atomically reads and clears the store to prevent races.
 *
 *  This used to live in the legacy useChatStreamParser hook; the current agent
 *  stream path never calls setPendingPackages, so the store stays empty unless
 *  a stream parser populates it again. */
let pendingPackagesStore: string[] = [];

export function setPendingPackages(packages: string[]): void {
  pendingPackagesStore = packages;
}

export function getPendingPackages(): string[] {
  const pkgs = pendingPackagesStore;
  pendingPackagesStore = [];
  return pkgs;
}
