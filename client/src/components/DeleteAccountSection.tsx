import { useState } from "react";
import { DELETE_ACCOUNT_PHRASE } from "@shared/limits";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { deleteAccount } from "@/lib/deleteAccount";

export default function DeleteAccountSection() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onOpenChange = (next: boolean) => {
    if (isDeleting) return;
    setOpen(next);
    setTyped("");
    setError(null);
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsDeleting(true);
    setError(null);
    try {
      await deleteAccount();
      toast({ title: "Account deleted", description: "Your account and all its data were removed." });
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      setError(
        code.startsWith("auth/popup") || code === "auth/cancelled-popup-request"
          ? "The Google window was closed or blocked. Nothing was deleted."
          : code === "auth/user-mismatch"
            ? "You chose a different Google account. Nothing was deleted."
            : "Your account could not be deleted. Please try again.",
      );
      setIsDeleting(false);
    }
  };

  return (
    <section aria-labelledby="delete-account" className="border-t border-border pt-4">
      <h2 id="delete-account" className="text-sm font-semibold text-foreground">
        Delete account
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Removes your profile, snippets, collections and comments, and the comments of others on your
        snippets. This cannot be undone. Export your snippets first if you want to keep them.
      </p>
      <Button variant="destructive" size="sm" className="mt-3" onClick={() => onOpenChange(true)}>
        Delete account…
      </Button>

      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <form onSubmit={handleDelete} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                All your data is deleted at once and cannot be restored. Google asks you to choose your
                account again to confirm that it is you.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="deletePhrase">
                Type <strong>{DELETE_ACCOUNT_PHRASE}</strong> to confirm
              </Label>
              <Input
                id="deletePhrase"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                disabled={isDeleting}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={isDeleting}>
                Cancel
              </AlertDialogCancel>
              <Button
                type="submit"
                variant="destructive"
                disabled={isDeleting || typed.trim().toLowerCase() !== DELETE_ACCOUNT_PHRASE}
              >
                {isDeleting ? "Deleting…" : "Delete my account"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
