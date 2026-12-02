import { createMemo } from "solid-js";

/**
 * The device's position, asked for once. An async read: it is not ready until
 * the browser answers, so read it under a <Loading> (a refusal goes to the
 * nearest <Errored>).
 */
export function useUserCurrentLocation(options: PositionOptions = {}) {
  return createMemo(
    () =>
      new Promise<GeolocationCoordinates>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error("Geolocation is not supported by this browser."));
        } else {
          navigator.geolocation.getCurrentPosition(
            (position) => resolve(position.coords),
            // GeolocationPositionError is not an Error; keep it as the cause.
            (error) => reject(new Error(error.message, { cause: error })),
            options,
          );
        }
      }),
  );
}
