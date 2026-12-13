// LocationContext.tsx
import { createContext, useContext, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";

export interface UserLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface LocationContextValue {
  userLocation: () => UserLocation | null;
  isLoadingLocation: () => boolean;
  error: () => string | null;
  requestLocation: () => Promise<void>;
  permissionStatus: () => string | null;
  /**
   * The latest fix of the live watch; null while nobody watches or before the
   * first fix. Only the live day reads it.
   */
  liveFix: () => LiveFix | null;
  /** True while the device is being watched. */
  isWatching: () => boolean;
  /**
   * Asks for live location and answers with the way to give it up. The device
   * is watched only while someone holds a watch, and only once permission is
   * already granted or a holder passed `prompt` (from a tap, never on load).
   */
  watchLocation: (opts?: { prompt?: boolean }) => () => void;
}

export interface LiveFix extends UserLocation {
  /** When the device took the fix, in milliseconds since the epoch. */
  timestamp: number;
}

// Null rather than no default, so a screen outside the provider can ask and get "none".
const LocationContext = createContext<LocationContextValue | null>(null);

export function useUserLocation() {
  const context = useContext(LocationContext);
  if (!context) {
    throw new Error("useLocation must be used within a LocationProvider");
  }
  return context;
}

/** The same, or nothing where there is no provider (a component test, an embed). */
export function useUserLocationIfAny(): LocationContextValue | undefined {
  return useContext(LocationContext) ?? undefined;
}

interface LocationProviderProps {
  children: JSX.Element;
}

/** GeolocationPositionError codes. Do not rely on `instanceof` — Safari often throws DOMException. */
const GEO_PERMISSION_DENIED = 1;
const GEO_POSITION_UNAVAILABLE = 2;
const GEO_TIMEOUT = 3;

function geolocationFailure(err: unknown): { message: string; denied: boolean } {
  const code =
    typeof err === "object" && err !== null && "code" in err ? Number(err.code) : Number.NaN;

  if (code === GEO_PERMISSION_DENIED) {
    return { message: "Location access was denied by the user.", denied: true };
  }
  if (code === GEO_POSITION_UNAVAILABLE) {
    return { message: "Location information is unavailable.", denied: false };
  }
  if (code === GEO_TIMEOUT) {
    return { message: "The request to get your location timed out.", denied: false };
  }
  if (err instanceof Error && err.message) {
    return { message: err.message, denied: false };
  }
  return { message: "Failed to get location.", denied: false };
}

export function LocationProvider(props: LocationProviderProps) {
  const [userLocation, setUserLocation] = createSignal<UserLocation | null>(null);
  const [isLoadingLocation, setisLoadingLocation] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [permissionStatus, setPermissionStatus] = createSignal<string | null>(null);

  const [liveFix, setLiveFix] = createSignal<LiveFix | null>(null);
  const [isWatching, setIsWatching] = createSignal(false);

  const isGeolocationSupported = "geolocation" in navigator;

  // The live watch. Plain variables, because they are read from callbacks the
  // browser fires and from release functions, never from the page.
  let watchers = 0;
  let watchId: number | undefined;
  let granted = false;

  const stopWatch = () => {
    if (watchId === undefined) return;
    navigator.geolocation.clearWatch(watchId);
    watchId = undefined;
    setIsWatching(false);
  };

  /** Starts watching if someone wants it and it will not surprise the traveller with a prompt. */
  const startWatch = (mayPrompt: boolean) => {
    if (!isGeolocationSupported || watchers === 0 || watchId !== undefined) return;
    if (!mayPrompt && !granted) return;
    setIsWatching(true);
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        granted = true;
        const fix: LiveFix = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        };
        setLiveFix(fix);
        setUserLocation({
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracy: fix.accuracy,
        });
        setPermissionStatus("granted");
        setError(null);
      },
      (err) => {
        const { message, denied } = geolocationFailure(err);
        setError(message);
        if (!denied) return;
        // Nothing more will come; a later grant starts it again.
        granted = false;
        setPermissionStatus("denied");
        stopWatch();
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
    );
  };

  const watchLocation = (opts: { prompt?: boolean } = {}) => {
    watchers++;
    startWatch(opts.prompt === true);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      watchers--;
      if (watchers > 0) return;
      stopWatch();
      setLiveFix(null);
    };
  };

  // Function to request location and trigger the browser prompt
  const requestLocation = async () => {
    if (!isGeolocationSupported) {
      const message = "Geolocation is not supported by your browser.";
      setError(message);
      throw new Error(message);
    }

    setisLoadingLocation(true);
    setError(null);

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000, // 10 seconds timeout
          maximumAge: 0, // No cached position
        });
      });

      const coords: UserLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      };

      setUserLocation(coords);
      granted = true;
      setPermissionStatus("granted");
    } catch (err) {
      const { message, denied } = geolocationFailure(err);
      if (denied) {
        setPermissionStatus("denied");
      }
      setError(message);
      throw new Error(message, { cause: err });
    } finally {
      setisLoadingLocation(false);
    }
  };

  // Initialize permission status and listen for changes (without auto-requesting)
  onSettled(() => {
    if (!isGeolocationSupported) {
      setError("Geolocation is not supported by your browser.");
      return;
    }

    if ("permissions" in navigator) {
      // No catch: a browser that cannot answer leaves the status unknown, as
      // it starts, and the rejection stays visible to error reporting.
      void navigator.permissions.query({ name: "geolocation" }).then((permission) => {
        setPermissionStatus(permission.state);
        granted = permission.state === "granted";
        startWatch(false);
        // Only auto-fetch if permission was already granted previously
        // This avoids triggering the browser prompt on page load
        if (permission.state === "granted") {
          void requestLocation().catch(() => {});
        }

        // Listen for permission changes
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- a fresh PermissionStatus with one handler
        permission.onchange = () => {
          setPermissionStatus(permission.state);
          granted = permission.state === "granted";
          if (permission.state === "granted") {
            startWatch(false);
            void requestLocation().catch(() => {});
          } else if (permission.state === "denied") {
            stopWatch();
          }
        };
      });
    }
  });

  // Returned, not `onCleanup`: stopping writes a signal, which Solid allows only
  // from a cleanup handed back like this.
  onSettled(() => stopWatch);

  const contextValue: LocationContextValue = {
    userLocation,
    isLoadingLocation,
    error,
    requestLocation,
    permissionStatus,
    liveFix,
    isWatching,
    watchLocation,
  };

  return <LocationContext value={contextValue}>{props.children}</LocationContext>;
}
