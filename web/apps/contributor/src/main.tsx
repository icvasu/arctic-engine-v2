import "@arctic/ui/theme.css";
import "./app.css";
import { ApiError } from "@arctic/ui/http.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { App } from "./App";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      // A 4xx will not fix itself on retry; a flaky network might.
      retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 1
    }
  }
});

const mobile = window.matchMedia("(max-width: 760px)").matches;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
        <Toaster position={mobile ? "bottom-center" : "bottom-right"} richColors closeButton />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
