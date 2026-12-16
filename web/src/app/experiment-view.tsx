"use client";

import { useEffect, useState } from "react";

import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageCanvas } from "@/components/whiteboard/PageCanvas";
import { PageNav } from "@/components/whiteboard/PageNav";
import { PageSidebar } from "@/components/whiteboard/PageSidebar";
import { PageTitle } from "@/components/whiteboard/PageTitle";
import { Toolbar } from "@/components/whiteboard/Toolbar";
import { spreadPageNumbers, useWhiteboard } from "@/hooks/use-whiteboard";
import { useWhiteboardShortcuts } from "@/hooks/use-whiteboard-shortcuts";
import { cn } from "@/lib/utils";
import { whiteboardStorage } from "@/whiteboard/storage";

const SIDEBAR_OPEN_KEY = "excalibooks.sidebarOpen";

export function ExperimentView() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const {
    meta,
    pages,
    activePageNumber,
    tool,
    setTool,
    status,
    transferTargetPage,
    summariesVersion,
    fileInputRef,
    handleCommit,
    handleRenamePage,
    handleReady,
    handleActivate,
    goToPage,
    handleToggleFavorite,
    handleUndo,
    handleRedo,
    handleTransferHover,
    handleTransferRequest,
    moveSpread,
    withEngine,
    handleImageFile,
  } = useWhiteboard(whiteboardStorage);

  useWhiteboardShortcuts({
    withEngine,
    onUndo: handleUndo,
    onRedo: handleRedo,
  });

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
          notebookId={meta.id}
          pageCount={meta.pageCount}
          activePageNumber={activePageNumber}
          onNavigate={(pageNumber) => void goToPage(pageNumber)}
          onToggleFavorite={handleToggleFavorite}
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
                onClick={() => void moveSpread(-1)}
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
                  <div key={pageNumber} className="flex flex-col gap-2">
                    <PageTitle
                      pageNumber={pageNumber}
                      name={page.name}
                      active={active}
                      onRename={handleRenamePage}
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
                        onActivate={handleActivate}
                        onCommit={handleCommit}
                        onToolChange={setTool}
                        onReady={handleReady}
                        onTransferRequest={handleTransferRequest}
                        onTransferHover={handleTransferHover}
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
                onClick={() => void moveSpread(1)}
              />
            </div>
          </div>

          <div className="flex justify-center pb-5">
            <Toolbar
              tool={tool}
              onToolChange={setTool}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onImage={() => fileInputRef.current?.click()}
              onSendToBack={() =>
                withEngine((engine) => engine.sendSelectionToBack())
              }
              onBringToFront={() =>
                withEngine((engine) => engine.bringSelectionToFront())
              }
              onZoomIn={() => withEngine((engine) => engine.zoomIn())}
              onZoomOut={() => withEngine((engine) => engine.zoomOut())}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => void handleImageFile(event)}
          />
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
