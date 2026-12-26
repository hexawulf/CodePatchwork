import { Button } from "@/components/ui/button";
import { useAuthContext } from "@/contexts/AuthContext";

function explain(status: number | undefined): string {
  if (status === 403) return "The email address of this account is not verified, so it cannot be used here.";
  if (status === 401) return "Your sign-in is no longer valid. Sign out, then sign in again.";
  if (status === 429) return "There were too many requests from your network. Please wait a few minutes.";
  return "The server did not answer as expected. Your snippets are safe.";
}

/** Shown while Firebase is signed in but the account could not be loaded. */
export default function SessionProblem() {
  const { problem, retry, signOut } = useAuthContext();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
      <h1 className="text-xl font-semibold text-foreground">We could not load your account</h1>
      <p role="alert" className="mt-2 max-w-md text-sm text-muted-foreground">
        {explain(problem?.status)} You are still signed in on this device.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button onClick={() => void retry()}>Try again</Button>
        <Button variant="outline" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </main>
  );
}
