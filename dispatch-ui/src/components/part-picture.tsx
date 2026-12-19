import { createContext, useContext } from "react";
import { cn } from "cn";

// The city draws the pictures from its 3D models; null for a kind without one.
export const PartPictures = createContext<(ref: string) => string | null>(() => null);

export function PartPicture({ part, className }: { part: string; className?: string }) {
  const src = useContext(PartPictures)(part);
  return src && <img src={src} alt="" className={cn("size-10 shrink-0 rounded-md object-cover", className)} />;
}
