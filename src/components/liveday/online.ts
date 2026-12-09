import { createSignal, onSettled } from "solid-js";

/** Whether the browser says it has a connection. */
export function createOnline(): () => boolean {
  const [online, setOnline] = createSignal(typeof navigator === "undefined" || navigator.onLine);
  const changed = (e: Event) => setOnline(e.type === "online");
  onSettled(() => {
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    return () => {
      window.removeEventListener("online", changed);
      window.removeEventListener("offline", changed);
    };
  });
  return online;
}
