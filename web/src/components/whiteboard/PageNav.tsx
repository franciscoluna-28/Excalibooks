"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PageNavProps {
  direction: "previous" | "next";
  disabled: boolean;
  onClick: () => void;
  className?: string;
}

export function PageNav({
  direction,
  disabled,
  onClick,
  className,
}: PageNavProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-auto px-4 py-2 text-3xl font-normal text-muted-foreground hover:bg-transparent hover:text-foreground disabled:opacity-30",
        className,
      )}
      style={{ fontFamily: '"Virgil", cursive' }}
    >
      {direction === "previous" ? "Back" : "Next"}
    </Button>
  );
}
