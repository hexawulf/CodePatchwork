import { Link } from "wouter";
import { Sparkles } from "lucide-react";
import { useAuthContext } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import Layout from "@/components/Layout";
import PublicGalleryView from "@/components/PublicGalleryView";

export default function PublicHome() {
  const { signIn } = useAuthContext();

  return (
    <Layout isPublicView={true}>
      <section className="mb-6 rounded-2xl border border-border bg-gradient-to-br from-primary/10 via-card to-card px-5 py-5 text-center shadow-sm sm:py-6">
        <div className="mx-auto mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-0.5 text-xs font-medium text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          Public Snippet Gallery
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-4xl">
          Your visual library for reusable code.
        </h1>
        <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">
          Collect, syntax-highlight, organize into collections, and share clean snippets in seconds.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <Button size="default" onClick={() => signIn()} className="font-medium">
            Sign in with Google
          </Button>
          <Button size="default" variant="outline" asChild className="font-medium">
            <Link href="/demo">Try the demo, no sign-in</Link>
          </Button>
        </div>
      </section>

      <PublicGalleryView mode="signed-out" />
    </Layout>
  );
}
