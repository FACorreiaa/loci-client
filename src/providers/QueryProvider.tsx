// Query Provider Component for @tanstack/solid-query
import { onSettled } from "solid-js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { SolidQueryDevtools } from "@tanstack/solid-query-devtools";
import { queryClient, performanceUtils, offlineUtils } from "@/lib/query-client";
import type { JSX } from "@solidjs/web";

interface QueryProviderProps {
  children: JSX.Element;
  client?: QueryClient;
}

export const QueryProvider = (props: QueryProviderProps) => {
  onSettled(() => {
    // Log queries taking longer than 2s, in development only.
    const stopLogging = import.meta.env.DEV ? performanceUtils.logSlowQueries(2000) : undefined;
    const stopOfflineSupport = offlineUtils.setupOfflineSupport();

    return () => {
      stopLogging?.();
      stopOfflineSupport();
    };
  });

  return (
    <QueryClientProvider client={props.client ?? queryClient}>
      {props.children}

      {/* Show devtools only in development */}
      {import.meta.env.DEV && <SolidQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  );
};

export default QueryProvider;
