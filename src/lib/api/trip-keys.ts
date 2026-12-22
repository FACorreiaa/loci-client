// Apart from trips.ts so a page can refresh the trips list without loading all of it.

/** Which trips a list shows: kept ones, drafts, or the recently deleted. */
export type TripFilter = "kept" | "drafts" | "deleted";

export const tripKeys = {
  all: ["trips"] as const,
  list: () => ["trips", "list"] as const,
  listWithMember: () => ["trips", "list", "with-member"] as const,
  listFiltered: (filter: TripFilter, includeMember: boolean) =>
    ["trips", "list", "filter", filter, includeMember ? "with-member" : "own"] as const,
  versions: (id: string) => ["trips", "versions", id] as const,
  detail: (id: string) => ["trips", "detail", id] as const,
  progress: (id: string) => ["trips", "progress", id] as const,
  shared: (code: string) => ["trips", "shared", code] as const,
  friendFeed: () => ["trips", "friends", "feed"] as const,
  friendTrip: (id: string) => ["trips", "friends", "trip", id] as const,
  byUser: (userId: string) => ["trips", "user", userId] as const,
};
