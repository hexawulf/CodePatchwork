import { useCallback, useEffect, useMemo, useState, Suspense, lazy } from "react";
import { Redirect, Route, Router, Switch } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FlaskConical } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { PreferencesProvider } from "@/contexts/PreferencesContext";
import { SnippetProvider } from "@/contexts/SnippetContext";
import { CollectionProvider } from "@/contexts/CollectionContext";
import { DemoAuthProvider, useAuthContext, type AuthContextType } from "@/contexts/AuthContext";
import { buildQueryUrl } from "@/lib/queryClient";
import { demoRequest } from "./demoApi";
import { setDemoMode } from "./demoMode";

const NotFound = lazy(() => import("@/pages/not-found"));
const Home = lazy(() => import("@/pages/Home"));
const Explore = lazy(() => import("@/pages/Explore"));
const Collections = lazy(() => import("@/pages/Collections"));
const CollectionDetail = lazy(() => import("@/pages/CollectionDetail"));
const Tags = lazy(() => import("@/pages/Tags"));
const Settings = lazy(() => import("@/pages/Settings"));

const PageLoader = () => (
  <div className="flex h-screen items-center justify-center bg-background">
    <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
  </div>
);

/** Leaves the demo for the real app. A full page load also drops every piece of demo state. */
function leaveDemo() {
  window.location.assign("/");
}

function DemoBanner({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div
      role="region"
      aria-label="Demo notice"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-primary/30 bg-primary/10 px-4 py-1.5 text-xs text-foreground"
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <FlaskConical className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        Demo with sample data. Read-only, nothing is saved.
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Button size="sm" className="h-7 px-2.5 text-xs" onClick={onSignIn}>
          Sign in with Google
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={leaveDemo}>
          Exit demo
        </Button>
      </span>
    </div>
  );
}

function DemoRoutes() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/explore" component={Explore} />
        <Route path="/snippets">
          <Redirect to="/" />
        </Route>
        <Route path="/collections" component={Collections} />
        <Route path="/collections/:id" component={CollectionDetail} />
        <Route path="/tags" component={Tags} />
        <Route path="/settings" component={Settings} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

/**
 * The signed-out /demo workspace: the real library UI (facets, drawer, command palette,
 * collections, settings) on synthetic data, with every write refused. It uses its own
 * QueryClient and an in-browser API (`demoRequest`), so no demo data can reach the signed-in
 * cache and nothing here touches the network or the database.
 */
export default function DemoApp() {
  const realAuth = useAuthContext();

  // Switch demo mode on before any child renders or fetches, and off again on unmount.
  useState(() => {
    setDemoMode(true);
  });
  useEffect(() => {
    setDemoMode(true);
    return () => setDemoMode(false);
  }, []);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            queryFn: ({ queryKey }) => demoRequest("GET", buildQueryUrl(queryKey)),
            staleTime: Infinity,
            refetchOnWindowFocus: false,
            retry: false,
          },
          mutations: { retry: false },
        },
      }),
  );

  // A real sign-in started from the demo ends the demo.
  useEffect(() => {
    if (realAuth.user) leaveDemo();
  }, [realAuth.user]);

  const signIn = realAuth.signIn;
  const demoAuth = useMemo<AuthContextType>(
    () => ({
      user: { id: "demo", email: null, displayName: "Demo visitor", photoURL: null },
      loading: false,
      problem: null,
      retry: async () => {},
      isAuthenticated: true,
      signIn,
      signOut: async () => leaveDemo(),
    }),
    [signIn],
  );

  const handleSignIn = useCallback(() => {
    void signIn();
  }, [signIn]);

  return (
    <QueryClientProvider client={queryClient}>
      <DemoAuthProvider value={demoAuth}>
        <ThemeProvider>
          <PreferencesProvider>
            <SnippetProvider>
              <CollectionProvider>
                <TooltipProvider>
                  <div className="flex h-screen flex-col overflow-hidden">
                    <DemoBanner onSignIn={handleSignIn} />
                    <div className="min-h-0 flex-1 [&_.h-screen]:h-full">
                      <Router base="/demo">
                        <DemoRoutes />
                      </Router>
                    </div>
                  </div>
                  <Toaster />
                </TooltipProvider>
              </CollectionProvider>
            </SnippetProvider>
          </PreferencesProvider>
        </ThemeProvider>
      </DemoAuthProvider>
    </QueryClientProvider>
  );
}
