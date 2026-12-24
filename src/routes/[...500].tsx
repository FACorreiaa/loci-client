import { Home, RefreshCw } from "~/ui/icons";
import { Mascot } from "~/components/brand/Mascot";
import { Button } from "~/ui/button";

const handleRefresh = () => {
  window.location.reload();
};

export default function ServerError() {
  return (
    <div class="min-h-screen flex items-center justify-center px-4 py-8">
      <div class="text-center max-w-md mx-auto loci-card p-8">
        <div class="mb-6 flex justify-center">
          <Mascot state="error" width={120} decorative idle />
        </div>

        <h1 class="font-display text-3xl font-semibold text-foreground mb-4">
          Something went wrong
        </h1>
        <p class="text-muted-foreground mb-8 leading-relaxed">
          This page failed to load. Try again in a moment.
        </p>

        <div class="space-y-3 sm:space-y-0 sm:space-x-4 sm:flex sm:justify-center">
          <Button onClick={handleRefresh} class="w-full sm:w-auto gap-2">
            <RefreshCw class="w-4 h-4" />
            Try again
          </Button>
          <Button variant="outline" as="a" href="/" class="w-full sm:w-auto gap-2">
            <Home class="w-4 h-4" />
            Go to home
          </Button>
        </div>
      </div>
    </div>
  );
}
