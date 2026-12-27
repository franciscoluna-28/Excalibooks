"use client";

import { useEffect, useRef, useState } from "react";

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
import { useWhiteboard, useWhiteboardStore } from "@/hooks/use-whiteboard";
import { useWhiteboardShortcuts } from "@/hooks/use-whiteboard-shortcuts";
import { cn } from "@/lib/utils";
import { spreadPageNumbers } from "@/whiteboard/defaults";
import { whiteboardStorage } from "@/whiteboard/storage";

const SIDEBAR_OPEN_KEY = "excalibooks.sidebarOpen";

export function WhiteboardView() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [createNotebookOpen, setCreateNotebookOpen] = useState(false);
  const commander = useWhiteboard();
  const meta = useWhiteboardStore((state) => state.meta);
  const pages = useWhiteboardStore((state) => state.pages);
  const activePageNumber = useWhiteboardStore(
    (state) => state.activePageNumber,
  );
  const tool = useWhiteboardStore((state) => state.tool);
  const status = useWhiteboardStore((state) => state.status);
  const transferTargetPage = useWhiteboardStore(
    (state) => state.transferTargetPage,
  );
  const summariesVersion = useWhiteboardStore(
    (state) => state.summariesVersion,
  );
  const notebooks = useWhiteboardStore((state) => state.notebooks);
  // Engine plumbing bypasses the commander on purpose: the curated facade
  // stays feature-facing, registration and shortcuts reach the store directly.
  const withEngine = useWhiteboardStore((state) => state.withEngine);
  const setEngine = useWhiteboardStore((state) => state.setEngine);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useWhiteboardShortcuts({
    withEngine,
    onUndo: commander.undo,
    onRedo: commander.redo,
  });

  useEffect(() => {
    void commander.init();
  }, [commander]);

  useEffect(() => {
    const stored = window.localStorage.getItem(SIDEBAR_OPEN_KEY);
    setSidebarOpen(stored === "1");
  }, []);

  const handleSidebarOpenChange = (open: boolean) => {
    setSidebarOpen(open);
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "1" : "0");
  };

  if (!meta) {
    return (
      <main className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
        {status === "error"
          ? "Could not load the whiteboard."
          : "Loading whiteboard…"}
      </main>
    );
  }

  const pageNumbers = spreadPageNumbers(meta);
  const lastSpread = Math.max(0, Math.ceil(meta.pageCount / 2) - 1);
  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "error"
        ? "Save failed"
        : "Saved locally";

  return (
    <TooltipProvider delay={300}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={handleSidebarOpenChange}
        defaultOpen={false}
        className="h-dvh overflow-hidden"
      >
        <PageSidebar
          storage={whiteboardStorage}
          notebooks={notebooks}
          notebookId={meta.id}
          pageCount={meta.pageCount}
          activePageNumber={activePageNumber}
          onSwitchNotebook={(id) => void commander.switchNotebook(id)}
          onCreateNotebook={() => setCreateNotebookOpen(true)}
          onRenameNotebook={commander.renameNotebook}
          onNavigate={(pageNumber) => void commander.goToPage(pageNumber)}
          onToggleFavorite={commander.toggleFavorite}
          summariesVersion={summariesVersion}
        />

        <SidebarInset className="relative min-w-0 overflow-hidden bg-background">
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
            <SidebarTrigger />
            <span className="text-xs text-muted-foreground">
              Pages {pageNumbers[0]}–{pageNumbers[1]} of {meta.pageCount}
            </span>
          </div>
          <div className="pointer-events-none absolute right-5 top-4 text-xs text-muted-foreground">
            {statusLabel}
          </div>

          <div className="relative flex flex-1 items-center justify-center px-16">
            <div className="absolute left-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="previous"
                disabled={meta.spreadIndex <= 0}
                onClick={() => void commander.moveSpread(-1)}
              />
            </div>
            <div className="flex h-full min-h-0 items-center justify-center gap-8 py-12">
              {pageNumbers.map((pageNumber) => {
                const page = pages[pageNumber];
                if (!page) {
                  return null;
                }
                const active = pageNumber === activePageNumber;
                const transferTarget = pageNumber === transferTargetPage;
                return (
                  <div
                    key={`${meta.id}:${pageNumber}`}
                    className="flex flex-col gap-2"
                  >
                    <PageTitle
                      pageNumber={pageNumber}
                      name={page.name}
                      active={active}
                      onRename={commander.renamePage}
                    />
                    <div
                      className={cn(
                        "relative aspect-2/3 h-[min(72vh,760px)] min-h-105 overflow-hidden rounded-xl border bg-card shadow-sm",
                        active && !transferTarget && "ring-2 ring-wb-accent/40",
                        transferTarget && "ring-2 ring-wb-accent",
                      )}
                    >
                      <PageCanvas
                        storage={whiteboardStorage}
                        page={page}
                        active={active}
                        tool={tool}
                        onActivate={commander.activatePage}
                        onCommit={commander.commitPage}
                        onToolChange={commander.setTool}
                        onReady={setEngine}
                        onTransferRequest={commander.requestTransfer}
                        onTransferHover={commander.setTransferHover}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="absolute right-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="next"
                disabled={meta.spreadIndex >= lastSpread}
                onClick={() => void commander.moveSpread(1)}
              />
            </div>
          </div>

          <div className="flex justify-center pb-5">
            <Toolbar
              tool={tool}
              onToolChange={commander.setTool}
              onUndo={commander.undo}
              onRedo={commander.redo}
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
                void commander.insertImage(file);
              }
            }}
          />
        </SidebarInset>
      </SidebarProvider>
      <CreateNotebookDialog
        open={createNotebookOpen}
        onOpenChange={setCreateNotebookOpen}
        onCreate={(title) => void commander.createNotebook(title)}
      />
    </TooltipProvider>
  );
}
