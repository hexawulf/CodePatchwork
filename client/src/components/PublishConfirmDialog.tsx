import { useRef } from "react";
import type { SnippetView as Snippet } from "@shared/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface PublishConfirmDialogProps {
  snippet: Snippet | null;
  isPending?: boolean;
  onCancel: () => void;
  onConfirm: (snippet: Snippet) => void;
  onAfterConfirmClose?: () => void;
}

export default function PublishConfirmDialog({
  snippet,
  isPending = false,
  onCancel,
  onConfirm,
  onAfterConfirmClose,
}: PublishConfirmDialogProps) {
  const confirmedRef = useRef(false);

  if (!snippet) return null;

  return (
    <AlertDialog
      open={Boolean(snippet)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (confirmedRef.current) {
            event.preventDefault();
            confirmedRef.current = false;
            onAfterConfirmClose?.();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Make this snippet public?</AlertDialogTitle>
          <AlertDialogDescription>
            Anyone can find and copy &ldquo;{snippet.title}&rdquo; in the public gallery.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus disabled={isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={isPending}
            onClick={() => {
              confirmedRef.current = true;
              onConfirm(snippet);
            }}
          >
            Make public
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
