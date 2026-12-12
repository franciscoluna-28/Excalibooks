"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";

import { NotebookCanvas } from "@/components/notebook-canvas";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type Notebook, useNotebookPage } from "@/lib/api/queries";

const FIRST_PAGE = 1;

export function NotebookView() {
  const params = useParams<{ notebookID: string }>();
  const notebookID = params.notebookID;
  const router = useRouter();
  const queryClient = useQueryClient();

  const notebook = queryClient.getQueryData<Notebook>(["notebook", notebookID]);
  const page = useNotebookPage(notebookID, FIRST_PAGE);

  return (
    <main className="flex h-dvh flex-col">
      <header className="flex items-center justify-between gap-4 border-b px-4 py-3">
        <div className="flex flex-col">
          <h1 className="text-sm font-medium">
            {notebook?.display_name ?? "Notebook"}
          </h1>
          <p className="text-xs text-muted-foreground">Page {FIRST_PAGE}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => router.push("/")}>
          Back
        </Button>
      </header>

      <section className="relative flex-1">
        {page.isPending ? (
          <Skeleton className="absolute inset-0 rounded-none" />
        ) : page.isError ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-destructive">
            {page.error.message}
          </div>
        ) : (
          <NotebookCanvas
            notebookID={notebookID}
            pageNumber={FIRST_PAGE}
            content={page.data.content}
          />
        )}
      </section>
    </main>
  );
}
