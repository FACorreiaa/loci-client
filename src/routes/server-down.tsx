import { Component, createSignal, onSettled } from "solid-js";
import { RefreshCw, Home } from "~/ui/icons";
import { Mascot } from "~/components/brand/Mascot";
import { Button } from "~/ui/button";

const ServerDownPage: Component = () => {
  const [isRetrying, setIsRetrying] = createSignal(false);

  const handleRetry = async () => {
    setIsRetrying(true);

    try {
      // Test connection to the server
      const response = await fetch("/api/v1/health", {
        method: "GET",
        signal: AbortSignal.timeout(5000), // 5 second timeout
      });

      if (response.ok) {
        // Server is back up, reload the page
        window.location.reload();
      } else {
        throw new Error("Server still unavailable");
      }
    } catch (error) {
      console.log("Server still down:", error);
      // Keep the retry button enabled for another attempt
    } finally {
      setIsRetrying(false);
    }
  };

  // Auto-retry every 30 seconds
  onSettled(() => {
    const interval = setInterval(() => {
      if (!isRetrying()) {
        void handleRetry();
      }
    }, 30000);

    return () => clearInterval(interval);
  });

  return (
    <div class="min-h-screen flex items-center justify-center px-4 py-8">
      <div class="text-center max-w-md mx-auto loci-card p-8">
        <div class="mb-6 flex justify-center">
          <Mascot state="offline" width={120} decorative idle />
        </div>

        <h1 class="font-display text-3xl font-semibold text-foreground mb-4">
          Lugarly is unavailable
        </h1>
        <p class="text-muted-foreground mb-8 leading-relaxed">
          We can't reach our servers. This page checks again every 30 seconds.
        </p>

        <div class="space-y-3 sm:space-y-0 sm:space-x-4 sm:flex sm:justify-center">
          <Button onClick={handleRetry} disabled={isRetrying()} class="w-full sm:w-auto gap-2">
            <RefreshCw class={`w-4 h-4 ${isRetrying() ? "animate-spin" : ""}`} />
            {isRetrying() ? "Checking..." : "Try again"}
          </Button>
          <Button variant="outline" as="a" href="/" class="w-full sm:w-auto gap-2">
            <Home class="w-4 h-4" />
            Go to home
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ServerDownPage;
