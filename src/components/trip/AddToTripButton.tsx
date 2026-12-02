import { createSignal, Loading, Show } from "solid-js";
import { CalendarPlus, Check } from "~/ui/icons";
import { useAuth } from "~/contexts/AuthContext";
import { lazyChunk } from "~/lib/lazyChunk";
import type { POI } from "~/lib/api/types";

// The picker, its trips query and the add itself load on first open.
const AddToTripPicker = lazyChunk(() => import("./AddToTripPicker"));

interface AddToTripButtonProps {
  poi: POI;
  size?: "sm" | "md";
}

export default function AddToTripButton(props: AddToTripButtonProps) {
  const auth = useAuth();
  const [open, setOpen] = createSignal(false);
  const [message, setMessage] = createSignal<string | null>(null);

  return (
    <Show when={auth.isAuthenticated()}>
      <div class="relative">
        <button
          type="button"
          class={`inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 ${props.size === "md" ? "px-3 py-2 text-sm" : "px-2.5 py-1.5 text-xs"} font-medium text-primary transition-all hover:-translate-y-px hover:bg-primary/10 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
          onClick={() => {
            setOpen((value) => !value);
            setMessage(null);
          }}
          aria-expanded={open() ? "true" : "false"}
        >
          <CalendarPlus class="h-3.5 w-3.5" />
          Add to trip
        </button>
        <Show when={message()}>
          <span class="ml-2 inline-flex items-center gap-1 text-xs font-medium text-primary">
            <Check class="h-3.5 w-3.5" /> {message()}
          </span>
        </Show>

        <Show when={open()}>
          <div class="absolute bottom-full left-0 z-30 mb-2 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl">
            <p class="text-sm font-semibold">Add {props.poi.name}</p>
            {/* Mounted only while open, so each open starts without an old error. */}
            <Loading fallback={<div class="mt-3 h-20 animate-pulse rounded-lg bg-muted" />}>
              <AddToTripPicker
                poi={props.poi}
                onAdded={(text) => {
                  setMessage(text);
                  setOpen(false);
                }}
              />
            </Loading>
          </div>
        </Show>
      </div>
    </Show>
  );
}
