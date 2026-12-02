import { MoreHorizontal } from "~/ui/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/ui/dropdown-menu";
import { buttonVariants } from "~/ui/button";
import { cn } from "~/lib/utils";
import type { Trip } from "~/lib/api/trips";

/**
 * The ⋯ menu on one of your own trips. Callers render it only for owner rows
 * (`!trip.owner`): every action behind it is owner-only on the server.
 */
export default function TripRowMenu(props: {
  trip: Trip;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleKept: () => void;
}) {
  return (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "h-8 w-8 text-muted-foreground hover:text-foreground",
        )}
        aria-label="Trip actions"
      >
        <MoreHorizontal class="h-4 w-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="w-48">
        <DropdownMenuItem onSelect={props.onRename}>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={props.onDuplicate}>Duplicate</DropdownMenuItem>
        <DropdownMenuItem onSelect={props.onToggleKept}>
          {props.trip.savedAt ? "Move to drafts" : "Keep"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.onDelete} class="text-destructive">
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
