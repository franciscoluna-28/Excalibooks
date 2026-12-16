"use client";

import dynamic from "next/dynamic";

const ExperimentView = dynamic(
  () => import("./experiment-view").then((module) => module.ExperimentView),
  {
    ssr: false,
    loading: () => (
      <main className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
        Loading whiteboard…
      </main>
    ),
  },
);

export function ExperimentViewLoader() {
  return <ExperimentView />;
}
