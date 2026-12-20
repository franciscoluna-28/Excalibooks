"use client";

import dynamic from "next/dynamic";

const WhiteboardView = dynamic(
  () => import("./whiteboard-view").then((module) => module.WhiteboardView),
  {
    ssr: false,
    loading: () => (
      <main className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
        Loading whiteboard…
      </main>
    ),
  },
);

export default function HomePage() {
  return <WhiteboardView />;
}
