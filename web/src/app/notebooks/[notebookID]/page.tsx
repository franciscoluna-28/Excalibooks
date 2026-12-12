import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { NotebookView } from "./notebook-view";

export default function NotebookPage() {
  return (
    <Suspense
      fallback={
        <div className="h-dvh">
          <Skeleton className="h-full w-full rounded-none" />
        </div>
      }
    >
      <NotebookView />
    </Suspense>
  );
}
