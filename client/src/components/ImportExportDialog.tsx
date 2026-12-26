import { useMemo, useRef, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, invalidateSnippetQueries } from "@/lib/queryClient";
import { downloadSnippetsExport } from "@/lib/exportSnippets";
import {
  applyImportVisibility,
  buildImportBatches,
  parseImportPreview,
  runBatchedImport,
  type CleanImportItem,
  type ImportBatchResponse,
  type ImportProgress,
} from "@/lib/importBatcher";
import { Download, AlertCircle, Upload, CheckCircle2, AlertTriangle } from "lucide-react";
import { useAuthContext } from "@/contexts/AuthContext";

interface ImportExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface CompletedSummary {
  saved: number;
  totalAttempted: number;
  skippedIssues: Array<{ title: string; reason: string }>;
}

interface PartialFailureState {
  savedSoFar: number;
  totalAttempted: number;
  remainingCount: number;
  errorMessage: string;
  noResponse: boolean;
  skippedIssues: Array<{ title: string; reason: string }>;
}

export default function ImportExportDialog({ open, onOpenChange }: ImportExportDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuthContext();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState("import");
  const [importData, setImportData] = useState("");
  const [dragging, setDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [partialFailure, setPartialFailure] = useState<PartialFailureState | null>(null);
  const [completed, setCompleted] = useState<CompletedSummary | null>(null);
  const [retryQueue, setRetryQueue] = useState<CleanImportItem[] | null>(null);
  const [publishMarked, setPublishMarked] = useState(false);

  const preview = useMemo(() => parseImportPreview(importData), [importData]);
  const markedPublic = preview.valid.filter((item) => item.isPublic).length;
  // The choice is written into the items, so a retry keeps it.
  const batchPlan = useMemo(
    () => buildImportBatches(applyImportVisibility(preview.valid, publishMarked)),
    [preview.valid, publishMarked],
  );

  const sendableCount = retryQueue
    ? retryQueue.length
    : batchPlan.batches.reduce((sum, batch) => sum + batch.length, 0);

  const resetImportRunState = () => {
    setError(null);
    setProgress(null);
    setPartialFailure(null);
    setCompleted(null);
    setRetryQueue(null);
    setPublishMarked(false);
  };

  const handleImportDataChange = (value: string) => {
    resetImportRunState();
    setImportData(value);
  };

  const loadFile = async (file: File) => {
    resetImportRunState();
    if (file.size > 5 * 1024 * 1024) {
      setError("File exceeds 5 MB limit.");
      return;
    }
    const text = await file.text();
    setImportData(text);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await loadFile(file);
  };

  const handleImport = async () => {
    setError(null);
    setCompleted(null);

    if (!user) {
      setError("You must be logged in to import snippets.");
      return;
    }

    const isRetry = retryQueue !== null && retryQueue.length > 0;
    const plan = isRetry ? buildImportBatches(retryQueue) : batchPlan;
    const priorSaved = isRetry && partialFailure ? partialFailure.savedSoFar : 0;
    const priorIssues = isRetry && partialFailure ? partialFailure.skippedIssues : [];
    const totalAttempted =
      isRetry && partialFailure
        ? partialFailure.totalAttempted
        : plan.batches.reduce((sum, batch) => sum + batch.length, 0) + plan.oversized.length;

    if (!isRetry && (preview.error || preview.valid.length === 0)) {
      setError(preview.error || "No valid snippets found to import.");
      return;
    }

    const oversizedIssues = isRetry
      ? []
      : plan.oversized.map((item) => ({
          title: item.title,
          reason: `Too large for a single request (${Math.ceil(item.bytes / 1024)} KB > 900 KB limit)`,
        }));

    if (plan.batches.length === 0) {
      setCompleted({
        saved: priorSaved,
        totalAttempted,
        skippedIssues: [...priorIssues, ...oversizedIssues],
      });
      return;
    }

    const batchTotal = plan.batches.reduce((sum, b) => sum + b.length, 0);
    setIsLoading(true);
    setPartialFailure(null);
    setProgress({
      processed: priorSaved,
      total: priorSaved + batchTotal,
      saved: priorSaved,
    });

    try {
      const outcome = await runBatchedImport(
        plan.batches,
        (batch) =>
          apiRequest<ImportBatchResponse>("POST", "/api/snippets/import", {
            snippets: batch,
          }),
        (p) => {
          setProgress({
            processed: priorSaved + p.processed,
            total: priorSaved + p.total,
            saved: priorSaved + p.saved,
          });
        },
      );

      const cumulativeSaved = priorSaved + outcome.savedCount;
      const allIssues = [...priorIssues, ...oversizedIssues, ...outcome.failedItems];

      if (cumulativeSaved > 0) {
        invalidateSnippetQueries(queryClient);
      }

      if (outcome.stoppedError) {
        setRetryQueue(outcome.remaining);
        setImportData(JSON.stringify(outcome.remaining, null, 2));
        setPartialFailure({
          savedSoFar: cumulativeSaved,
          totalAttempted,
          remainingCount: outcome.remaining.length,
          errorMessage: outcome.stoppedError,
          noResponse: outcome.noResponse,
          skippedIssues: allIssues,
        });
        toast({
          title: "Import stopped early",
          description: `Saved ${cumulativeSaved} snippets. ${outcome.remaining.length} unsent snippets remain.`,
          variant: "destructive",
        });
      } else {
        setRetryQueue(null);
        setPartialFailure(null);
        setCompleted({
          saved: cumulativeSaved,
          totalAttempted,
          skippedIssues: allIssues,
        });
        toast({
          title: "Snippets Imported",
          description: `Imported ${cumulativeSaved} of ${totalAttempted} snippets.`,
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleExport = async () => {
    setError(null);
    if (!user) {
      setError("You must be logged in to export snippets.");
      return;
    }

    try {
      setIsLoading(true);
      const count = await downloadSnippetsExport();
      toast({
        title: "Snippets Exported",
        description: `${count} snippets exported as JSON.`,
      });
      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to export snippets";
      setError(`${msg}. Please try again.`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    // Closing unmounts the dialog and would lose the unsent snippets of a running import.
    if (!nextOpen && isLoading) return;
    if (!nextOpen) {
      setImportData("");
      setDragging(false);
      resetImportRunState();
    }
    onOpenChange(nextOpen);
  };

  const shownError = error || (importData.trim() ? preview.error : null);
  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[540px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import / Export Library</DialogTitle>
          <DialogDescription>
            Drop a JSON export file, paste snippets below, or back up your entire library.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="import" value={activeTab} onValueChange={setActiveTab} className="pt-2">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="import" disabled={isLoading}>
              Import JSON
            </TabsTrigger>
            <TabsTrigger value="export" disabled={isLoading}>
              Export JSON
            </TabsTrigger>
          </TabsList>

          <TabsContent value="import" className="pt-4 space-y-4">
            {completed ? (
              <div
                role="status"
                className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm"
              >
                <div className="flex items-start gap-2.5 text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                  <div>
                    <p className="font-semibold">Import complete</p>
                    <p className="mt-0.5 text-xs">
                      Saved {completed.saved} of {completed.totalAttempted}{" "}
                      {completed.totalAttempted === 1 ? "snippet" : "snippets"}.
                    </p>
                  </div>
                </div>

                {completed.skippedIssues.length > 0 && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                    <p className="font-semibold mb-1">
                      Skipped {completed.skippedIssues.length}{" "}
                      {completed.skippedIssues.length === 1 ? "snippet" : "snippets"}:
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {completed.skippedIssues.slice(0, 8).map((item, idx) => (
                        <li key={`${item.title}-${idx}`} className="[overflow-wrap:anywhere]">
                          <span className="font-medium">{item.title}</span> — {item.reason}
                        </li>
                      ))}
                      {completed.skippedIssues.length > 8 && (
                        <li>and {completed.skippedIssues.length - 8} more</li>
                      )}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => !isLoading && fileInputRef.current?.click()}
                  className={`cursor-pointer rounded-lg border-2 border-dashed p-4 text-center transition-colors ${
                    dragging
                      ? "border-primary bg-primary/10"
                      : "border-border hover:border-primary/50 hover:bg-muted/40"
                  } ${isLoading ? "pointer-events-none opacity-60" : ""}`}
                >
                  <Upload className="mx-auto mb-1.5 h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium text-foreground">
                    Drop a `.json` file here or click to browse
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Accepts CodePatchwork JSON exports (large libraries are sent in batches automatically)
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) loadFile(file);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="importData">
                    {retryQueue ? `Unsent snippets remaining (${retryQueue.length})` : "Or paste JSON directly"}
                  </Label>
                  <Textarea
                    id="importData"
                    placeholder='[{"title": "Helper", "language": "typescript", "code": "..."}]'
                    value={importData}
                    onChange={(e) => handleImportDataChange(e.target.value)}
                    disabled={isLoading}
                    rows={6}
                    className="font-mono text-xs"
                  />
                </div>

                {isLoading && progress && (
                  <div role="status" className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
                    <div className="flex items-center justify-between text-xs font-medium text-foreground">
                      <span>
                        Importing {progress.processed} of {progress.total}
                      </span>
                      <span>{progressPct}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Import progress"
                      aria-valuenow={progress.processed}
                      aria-valuemin={0}
                      aria-valuemax={progress.total}
                      className="h-2 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full bg-primary transition-all duration-150"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {!isLoading && !partialFailure && importData.trim() && !preview.error && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        {sendableCount} valid {sendableCount === 1 ? "snippet" : "snippets"} ready
                        {batchPlan.batches.length > 1 ? ` (${batchPlan.batches.length} batches)` : ""}
                        {preview.skipped > 0 ? ` · ${preview.skipped} skipped (missing code)` : ""}
                      </span>
                    </div>

                    {markedPublic > 0 && (
                      <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3 text-xs">
                        <div>
                          <Label htmlFor="import-publish" className="cursor-pointer text-xs font-semibold">
                            Publish the snippets marked public
                          </Label>
                          <p id="import-publish-hint" className="mt-0.5 text-muted-foreground">
                            {markedPublic} of {preview.valid.length}{" "}
                            {preview.valid.length === 1 ? "snippet is" : "snippets are"} marked public in this
                            file.{" "}
                            {publishMarked
                              ? "Anyone will be able to find them in the public gallery."
                              : "All snippets will be imported as private."}
                          </p>
                        </div>
                        <Switch
                          id="import-publish"
                          aria-describedby="import-publish-hint"
                          checked={publishMarked}
                          onCheckedChange={setPublishMarked}
                        />
                      </div>
                    )}

                    {batchPlan.oversized.length > 0 && (
                      <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <p className="font-semibold">
                            {batchPlan.oversized.length}{" "}
                            {batchPlan.oversized.length === 1 ? "snippet exceeds" : "snippets exceed"} the 900 KB
                            request limit and will be skipped:
                          </p>
                          <ul className="mt-1 list-disc pl-4 space-y-0.5">
                            {batchPlan.oversized.slice(0, 5).map((item) => (
                              <li key={`${item.index}-${item.title}`} className="[overflow-wrap:anywhere]">
                                <span className="font-medium">{item.title}</span> (
                                {Math.ceil(item.bytes / 1024)} KB)
                              </li>
                            ))}
                            {batchPlan.oversized.length > 5 && (
                              <li>and {batchPlan.oversized.length - 5} more</li>
                            )}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {partialFailure && (
                  <div
                    role="alert"
                    className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive dark:text-red-300"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="space-y-1">
                        <p className="font-semibold">
                          Import stopped after saving {partialFailure.savedSoFar} of{" "}
                          {partialFailure.totalAttempted} snippets.
                        </p>
                        <p>{partialFailure.errorMessage}</p>
                        {partialFailure.noResponse && (
                          <p className="font-medium">
                            The interrupted batch may or may not have been saved. Check your library before
                            you retry, or you may get duplicates.
                          </p>
                        )}
                        <p>
                          {partialFailure.remainingCount} {partialFailure.noResponse ? "unconfirmed" : "unsent"}{" "}
                          {partialFailure.remainingCount === 1 ? "snippet remains" : "snippets remain"} ready
                          to retry.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {shownError && !partialFailure && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive dark:text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{shownError}</span>
                  </div>
                )}
              </>
            )}
          </TabsContent>

          <TabsContent value="export" className="pt-4 space-y-4">
            <div className="rounded-lg border border-border bg-muted/40 p-6 text-center">
              <Download className="mx-auto mb-2.5 h-10 w-10 text-primary" />
              <h3 className="text-base font-semibold">Export All Snippets</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Download your full snippet library as a formatted JSON file for backup or migration.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </TabsContent>
        </Tabs>

        <DialogFooter>
          {completed ? (
            <Button onClick={() => handleOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={isLoading}>
                Cancel
              </Button>
              {activeTab === "import" ? (
                <Button
                  onClick={handleImport}
                  disabled={
                    (sendableCount === 0 && batchPlan.oversized.length === 0) ||
                    Boolean(preview.error) ||
                    isLoading
                  }
                >
                  {isLoading
                    ? progress
                      ? `Importing ${progress.processed} of ${progress.total}...`
                      : "Importing..."
                    : retryQueue
                      ? `Retry remaining (${retryQueue.length})`
                      : `Import (${sendableCount})`}
                </Button>
              ) : (
                <Button onClick={handleExport} disabled={isLoading}>
                  {isLoading ? "Exporting..." : "Download JSON"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
