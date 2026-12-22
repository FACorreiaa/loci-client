import { Button } from "~/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/ui/dialog";

/** Asked before "Mark them seen" when it would finish the trip: Undo cannot take the stamp back. */
export default function FinishTripDialog(props: {
  open: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>This will finish your trip</DialogTitle>
          <DialogDescription>
            It gets the Finished stamp. Undo reopens the places, but the stamp stays.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button type="button" onClick={() => props.onConfirm()}>
            Mark and finish
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
