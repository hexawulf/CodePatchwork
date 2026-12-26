import React, { useEffect, lazy, Suspense } from "react";
import { Redirect, Switch, Route, useLocation } from "wouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { PreferencesProvider } from "@/contexts/PreferencesContext";
import { SnippetProvider } from "@/contexts/SnippetContext";
import { CollectionProvider } from "@/contexts/CollectionContext";
import { useAuthContext } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";

const NotFound = lazy(() => import("@/pages/not-found"));
const Home = lazy(() => import("@/pages/Home"));
const Explore = lazy(() => import("@/pages/Explore"));
const PublicHome = lazy(() => import("@/pages/PublicHome"));
const Collections = lazy(() => import("@/pages/Collections"));
const CollectionDetail = lazy(() => import("@/pages/CollectionDetail"));
const Tags = lazy(() => import("@/pages/Tags"));
const Settings = lazy(() => import("@/pages/Settings"));
const SharedSnippet = lazy(() => import("@/pages/SharedSnippet"));
const DemoApp = lazy(() => import("@/demo/DemoApp"));
const SessionProblemPage = lazy(() => import("@/pages/SessionProblem"));

const PageLoader = () => (
  <div className="h-screen flex items-center justify-center bg-background">
    <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
  </div>
);

function AuthenticatedRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/explore" component={Explore} />
        <Route path="/snippets"><Redirect to="/" /></Route>
        <Route path="/collections" component={Collections} />
        <Route path="/collections/:id" component={CollectionDetail} />
        <Route path="/tags" component={Tags} />
        <Route path="/settings" component={Settings} />
        <Route path="/shared/:shareId" component={SharedSnippet} />
        <Route path="/login"><Redirect to="/" /></Route>
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function PublicRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/" component={PublicHome} />
        <Route path="/explore"><Redirect to="/" /></Route>
        <Route path="/login" component={SignInTriggerPage} />
        <Route path="/shared/:shareId" component={SharedSnippet} />
        <Route path="/snippets"><Redirect to="/" /></Route>
        <Route path="/collections"><Redirect to="/" /></Route>
        <Route path="/collections/:id"><Redirect to="/" /></Route>
        <Route path="/tags"><Redirect to="/" /></Route>
        <Route path="/settings"><Redirect to="/" /></Route>
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

// Kept outside the component: the page is unmounted while a sign-in runs.
let signInStarted = false;

const SignInTriggerPage: React.FC = () => {
  const { signIn, user } = useAuthContext();

  // Open the sign-in window once. After a failed or closed one the user decides.
  useEffect(() => {
    if (!user && !signInStarted) {
      signInStarted = true;
      void signIn();
    }
  }, [signIn, user]);

  if (user) {
    return <Redirect to="/" />;
  }

  return (
    <main className="h-screen flex flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <h1 className="text-lg font-semibold text-foreground">Sign in to CodePatchwork</h1>
      <Button onClick={() => void signIn()}>Sign in with Google</Button>
    </main>
  );
};

export default function App() {
  const { user, loading, problem } = useAuthContext();
  const [location] = useLocation();

  // The signed-out demo workspace has its own providers, cache and in-browser API. It is checked
  // before the auth loading state so a sign-in started from the demo does not unmount it.
  if (location === "/demo" || location.startsWith("/demo/")) {
    return (
      <Suspense fallback={<PageLoader />}>
        <DemoApp />
      </Suspense>
    );
  }

  if (loading) {
    return <PageLoader />;
  }

  if (problem) {
    return (
      <ThemeProvider>
        <Suspense fallback={<PageLoader />}>
          <SessionProblemPage />
        </Suspense>
        <Toaster />
      </ThemeProvider>
    );
  }

  const sessionKey = user?.id ?? "anonymous";

  return (
    <ThemeProvider>
      <PreferencesProvider>
        <SnippetProvider key={sessionKey}>
          <CollectionProvider key={sessionKey}>
            <TooltipProvider>
              {user ? <AuthenticatedRouter /> : <PublicRouter />}
              <Toaster />
            </TooltipProvider>
          </CollectionProvider>
        </SnippetProvider>
      </PreferencesProvider>
    </ThemeProvider>
  );
}
