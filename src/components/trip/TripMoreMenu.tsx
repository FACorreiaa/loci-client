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

/**
 * The "More" menu in the editor's action row: rename, history, delete.
 * Callers render it only for the owner on a server with trip tracking; every
 * action behind it is owner-only on the server.
 */
export default function TripMoreMenu(props: {
  onRename: () => void;
  onHistory: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-9 gap-1.5")}
        aria-label="More"
      >
        <MoreHorizontal class="h-4 w-4" aria-hidden="true" />
        More
      </DropdownMenuTrigger>
      <DropdownMenuContent class="w-44">
        <DropdownMenuItem onSelect={props.onRename}>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={props.onHistory}>History</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.onDelete} class="text-destructive">
          Delete trip
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
