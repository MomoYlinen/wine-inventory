export type HouseholdChoice = { kind: "new"; name: string } | {
  kind: "existing";
  id: string;
};

/** Exactly one of --household-name or --household; anything else is null (print usage). */
export function householdChoice(
  args: { "household-name"?: string; household?: string },
): HouseholdChoice | null {
  const name = args["household-name"]?.trim();
  const id = args.household?.trim();
  if (name && id) return null;
  if (name) return { kind: "new", name };
  if (id) return { kind: "existing", id };
  return null;
}
