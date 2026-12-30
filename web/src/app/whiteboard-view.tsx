"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CreateNotebookDialog } from "@/components/whiteboard/CreateNotebookDialog";
import { PageCanvas } from "@/components/whiteboard/PageCanvas";
import { PageNav } from "@/components/whiteboard/PageNav";
import { PageSidebar } from "@/components/whiteboard/PageSidebar";
import { PageTitle } from "@/components/whiteboard/PageTitle";
import { Toolbar } from "@/components/whiteboard/Toolbar";
import {
  WhiteboardLoadState,
  WhiteboardSaveStatus,
} from "@/components/whiteboard/WhiteboardStatus";
import { useWhiteboardShortcuts } from "@/hooks/use-whiteboard-shortcuts";
import { cn } from "@/lib/utils";
import {
  selectCurrentNotebookId,
  selectHasNext,
  selectHasPrevious,
  selectHasSaveError,
  selectIsSaving,
  selectVisiblePages,
  useWorkspaceState,
  workspace,
} from "@/workspace/workspace";

const SIDEBAR_OPEN_KEY = "excalibooks.sidebarOpen";

export function WhiteboardView() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [createNotebookOpen, setCreateNotebookOpen] = useState(false);
  const snapshot = useWorkspaceState((state) => state);
  const context = snapshot.context;
  const actions = workspace;
  const fileInputRef = useRef<HTMLInputElement>(null);

  useWhiteboardShortcuts({
    withEngine: actions.withActiveEditor,
    onUndo: actions.undo,
    onRedo: actions.redo,
    onInsertImage: (file) => {
      void actions
        .insertImage(file)
        .catch(() => toast.error("Could not insert image."));
    },
  });

  useEffect(() => {
    workspace.boot();
  }, []);

  useEffect(() => {
    const stored = window.localStorage.getItem(SIDEBAR_OPEN_KEY);
    setSidebarOpen(stored === "1");
  }, []);

  const handleSidebarOpenChange = (open: boolean) => {
    setSidebarOpen(open);
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "1" : "0");
  };

  if (!snapshot.matches("ready") || !context.notebook) {
    return (
      <WhiteboardLoadState
        status={snapshot.matches("failed") ? "error" : "loading"}
        onRetry={actions.boot}
      />
    );
  }

  const notebook = context.notebook;
  const pageNumbers = selectVisiblePages(context);
  const currentNotebookId = selectCurrentNotebookId(context);
  const isSaving = selectIsSaving(context);
  const hasSaveError = selectHasSaveError(context);
  const hasNext = selectHasNext(context);
  const hasPrevious = selectHasPrevious(context);
  const interactive = snapshot.matches({ ready: "idle" });

  return (
    <TooltipProvider delay={300}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={handleSidebarOpenChange}
        defaultOpen={false}
        className="h-dvh overflow-hidden"
      >
        <PageSidebar
          notebooks={context.notebooks}
          notebookId={currentNotebookId ?? notebook.id}
          activePageNumber={context.activePageNumber}
          summaries={context.summaries}
          thumbnails={context.thumbnails}
          onSwitchNotebook={actions.openNotebook}
          onCreateNotebook={() => setCreateNotebookOpen(true)}
          onNavigate={actions.goToPage}
          onToggleFavorite={actions.toggleFavorite}
        />

        <SidebarInset className="relative min-w-0 overflow-hidden bg-background">
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
            <SidebarTrigger />
            <span className="text-xs text-muted-foreground">
              Pages {pageNumbers[0]}–{pageNumbers[1]} of {notebook.pageCount}
            </span>
          </div>
          <WhiteboardSaveStatus
            isSaving={isSaving}
            hasError={hasSaveError}
            onRetry={() => void actions.retrySaves()}
          />

          <div className="relative flex flex-1 items-center justify-center px-16">
            <div className="absolute left-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="previous"
                disabled={!hasPrevious || !interactive}
                onClick={() => actions.moveSpread(-1)}
              />
            </div>
            <div className="flex h-full min-h-0 items-center justify-center gap-8 py-12">
              {pageNumbers.map((pageNumber) => {
                const page = context.pages[pageNumber];
                if (!page) {
                  return null;
                }
                const active = pageNumber === context.activePageNumber;
                const transferTarget =
                  pageNumber === context.transferTargetPage;
                return (
                  <div
                    key={`${notebook.id}:${pageNumber}`}
                    className="flex flex-col gap-2"
                  >
                    <PageTitle
                      pageNumber={pageNumber}
                      name={page.name}
                      active={active}
                      onRename={actions.renamePage}
                    />
                    <div
                      className={cn(
                        "relative aspect-2/3 h-[min(72vh,760px)] min-h-105 overflow-hidden rounded-xl border bg-card shadow-sm",
                        active && !transferTarget && "ring-2 ring-wb-accent/40",
                        transferTarget && "ring-2 ring-wb-accent",
                      )}
                    >
                      <PageCanvas
                        page={page}
                        active={active && interactive}
                        tool={context.tool}
                        revision={context.revisions[pageNumber] ?? 0}
                        registerEditor={actions.registerEditor}
                        onActivate={actions.activatePage}
                        onCommit={actions.commitPage}
                        onToolChange={actions.setTool}
                        onTransferRequest={actions.requestTransfer}
                        onTransferHover={actions.setTransferHover}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="absolute right-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="next"
                disabled={!hasNext || !interactive}
                onClick={() => actions.moveSpread(1)}
              />
            </div>
          </div>

          <div className="flex justify-center pb-5">
            <Toolbar
              tool={context.tool}
              onToolChange={actions.setTool}
              onUndo={actions.undo}
              onRedo={actions.redo}
              onImage={() => fileInputRef.current?.click()}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) {
                void actions
                  .insertImage(file)
                  .catch(() => toast.error("Could not insert image."));
              }
            }}
          />
        </SidebarInset>
      </SidebarProvider>
      <CreateNotebookDialog
        open={createNotebookOpen}
        onOpenChange={setCreateNotebookOpen}
        onCreate={actions.createNotebook}
      />
    </TooltipProvider>
  );
}
