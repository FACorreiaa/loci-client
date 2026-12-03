/**
 * The addresses the service worker keeps a copy of under "api-cache"
 * (vite.config.ts): Loci's own API, and nothing else.
 *
 * Only GETs are ever kept, and the app's calls are Connect POSTs, so what
 * this catches is the API's pictures (a recap's share image).
 *
 * The old pattern was `^https:\/\/api\.*`, which is any address that begins
 * with "https://api". It also took Mapbox: a directions request carries the
 * traveller's position and the map's token in its address, and that address
 * would have stayed on the device for a day.
 */
export const API_CACHE_PATTERN = /^https:\/\/api(-[a-z0-9]+)*\.lociai\.fyi\//i;
