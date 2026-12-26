import React, { useEffect, lazy, Suspense } from "react";
import { Redirect, Switch, Route, useLocation } from "wouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { PreferencesProvider } from "@/contexts/PreferencesContext";
import { SnippetProvider } from "@/contexts/SnippetContext";
import { CollectionProvider } from "@/contexts/CollectionContext";
import { useAuthContext } from "@/contexts/AuthContext";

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

const SignInTriggerPage: React.FC = () => {
  const { signIn, user, loading } = useAuthContext();

  useEffect(() => {
    if (!user && !loading) {
      signIn();
    }
  }, [signIn, user, loading]);

  if (user) {
    return <Redirect to="/" />;
  }

  return (
    <div className="h-screen flex flex-col items-center justify-center bg-background">
      <div className="mb-4 text-sm text-muted-foreground">
        {loading ? "Loading authentication..." : "Redirecting to sign-in..."}
      </div>
      {loading && (
        <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full" />
      )}
    </div>
  );
};

export default function App() {
  const { user, loading } = useAuthContext();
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
