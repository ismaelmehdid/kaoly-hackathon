import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "@/app";
import "@/index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <App />
    <Toaster theme="dark" position="bottom-left" />
  </TooltipProvider>,
);
