import "@arctic/ui/theme.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@arctic/ui/http.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { App } from "./App";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // A 4xx will not fix itself on retry; a network blip or 5xx might.
      retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status < 500)
    }
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <Toaster position="bottom-right" closeButton toastOptions={{ style: { fontFamily: "var(--st-font-body)" } }} />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
