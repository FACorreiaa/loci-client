// Its own module so the dashboard can link into the walk without loading the rest of
// `progress.ts`, which only the trip pages need.
export const pickUpHref = (tripId: string): string => `/trips/${tripId}?view=left`;
