import { Home, Search } from "~/ui/icons";
import { Mascot } from "~/components/brand/Mascot";
import { Button } from "~/ui/button";

export default function NotFound() {
  return (
    <div class="min-h-screen flex items-center justify-center px-4 py-8">
      <div class="text-center max-w-md mx-auto loci-card p-8">
        <div class="mb-6 flex justify-center">
          <Mascot state="error" width={120} decorative idle />
        </div>

        {/* Error Message */}
        <h1 class="font-display text-3xl font-semibold text-foreground mb-4">Page not found</h1>
        <p class="text-muted-foreground mb-8 leading-relaxed">
          The link may be old, or the address may have a typo.
        </p>

        {/* Action Buttons */}
        <div class="space-y-3 sm:space-y-0 sm:space-x-4 sm:flex sm:justify-center">
          <Button as="a" href="/" class="w-full sm:w-auto gap-2">
            <Home class="w-4 h-4" />
            Go to home
          </Button>
          <Button variant="outline" as="a" href="/chat" class="w-full sm:w-auto gap-2">
            <Search class="w-4 h-4" />
            Plan a trip
          </Button>
        </div>
      </div>
    </div>
  );
}
