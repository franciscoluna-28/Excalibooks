"use client";

import { Check, CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

interface WhiteboardLoadStateProps {
  status: "loading" | "error";
  onRetry: () => void;
}

export function WhiteboardLoadState({
  status,
  onRetry,
}: WhiteboardLoadStateProps) {
  if (status === "error") {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-6">
        <section
          className="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center shadow-sm"
          aria-live="assertive"
          aria-atomic="true"
          role="alert"
        >
          <div
            className="flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive"
            aria-hidden="true"
          >
            <CircleAlert className="size-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-sm font-semibold text-card-foreground">
              Notebook unavailable
            </h1>
            <p className="text-sm text-muted-foreground">
              Your local notebook couldn&apos;t be opened. Check browser storage
              and try again.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Retry
          </Button>
        </section>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6">
      <section
        className="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center shadow-sm"
        aria-live="polite"
        aria-atomic="true"
      >
        <div
          className="flex size-11 items-center justify-center rounded-full bg-wb-accent/10 text-wb-accent"
          aria-hidden="true"
        >
          <LoaderCircle className="size-5 motion-safe:animate-spin" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-sm font-semibold text-card-foreground">
            Opening your notebook
          </h1>
          <p className="text-sm text-muted-foreground">
            Loading your local pages…
          </p>
        </div>
      </section>
    </main>
  );
}

interface WhiteboardSaveStatusProps {
  isSaving: boolean;
  hasError: boolean;
  onRetry: () => void;
}

export function WhiteboardSaveStatus({
  isSaving,
  hasError,
  onRetry,
}: WhiteboardSaveStatusProps) {
  if (hasError) {
    return (
      <Button
        type="button"
        variant="destructive"
        size="xs"
        className="absolute right-5 top-3 z-10"
        onClick={onRetry}
        aria-live="polite"
      >
        <RefreshCw aria-hidden="true" />
        Retry save
      </Button>
    );
  }

  return (
    <output
      className="pointer-events-none absolute right-5 top-4 z-10 inline-flex items-center gap-1.5 rounded-md bg-background/85 px-2 py-1 text-xs text-muted-foreground"
      aria-live="polite"
      aria-atomic="true"
    >
      {isSaving ? (
        <LoaderCircle
          className="size-3 motion-safe:animate-spin"
          aria-hidden="true"
        />
      ) : (
        <Check className="size-3 text-primary" aria-hidden="true" />
      )}
      {isSaving ? "Saving…" : "Saved locally"}
    </output>
  );
}
