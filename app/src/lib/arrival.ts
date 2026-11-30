/** The Tänään arrival plays once per app launch (home shelf design): the first caller gets it. */
let taken = false;

export function takeArrival(): boolean {
  if (taken) return false;
  taken = true;
  return true;
}
