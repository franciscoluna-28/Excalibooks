"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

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
  const previous = direction === "previous";
  const Icon = previous ? ChevronLeft : ChevronRight;
  const label = previous ? "Previous spread" : "Next spread";

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "size-9 rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground focus-visible:bg-muted/80 focus-visible:text-foreground active:translate-y-0 disabled:bg-transparent disabled:text-muted-foreground/40",
        className,
      )}
    >
      <Icon className="size-5" strokeWidth={1.75} />
    </Button>
  );
}
