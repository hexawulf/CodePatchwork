import { useState, useEffect, useCallback, useRef } from "react";
import {
  onIdTokenChanged,
  type User as FirebaseUser,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "@firebase/auth";
import { auth, googleProvider } from "./firebase";
import { resetQueryCacheForAuthChange } from "./queryClient";
import { dismissAllToasts, toast } from "@/hooks/use-toast";

export interface AppUser {
  id: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

/** Why the signed-in Firebase account could not be loaded. status is undefined without an answer. */
export interface SessionProblem {
  status?: number;
}

class SyncError extends Error {
  constructor(readonly status?: number) {
    super(`/api/auth/user failed: ${status ?? "no answer"}`);
  }
}

const RETRY_DELAYS_MS = [1_000, 3_000];

/** Load the user behind an ID token. Repeats twice when the server is busy or not reachable. */
async function syncBackendUser(idToken: string, isCurrent: () => boolean): Promise<AppUser> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("/api/auth/user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    }).catch(() => null);
    if (res?.ok) return (await res.json()) as AppUser;

    const mayPass = !res || res.status === 429 || res.status >= 500;
    if (!mayPass || attempt >= RETRY_DELAYS_MS.length || !isCurrent()) throw new SyncError(res?.status);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
  }
}

export function useAuth() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<SessionProblem | null>(null);
  const lastUidRef = useRef<string | null>(null);
  const hasInitializedRef = useRef(false);
  const authSeqRef = useRef(0);

  /** Load the account of `fbUser`. A newer call, or a sign-out, makes this one a no-op. */
  const loadAccount = useCallback(async (fbUser: FirebaseUser) => {
    const seq = ++authSeqRef.current;
    const isCurrent = () => seq === authSeqRef.current;
    setLoading(true);
    setProblem(null);
    try {
      const synced = await syncBackendUser(await fbUser.getIdToken(true), isCurrent);
      if (!isCurrent()) return;
      resetQueryCacheForAuthChange();
      setUser(synced);
    } catch (err) {
      if (!isCurrent()) return;
      console.error("[useAuth] could not load the account:", err);
      resetQueryCacheForAuthChange();
      lastUidRef.current = null;
      setUser(null);
      // Firebase is still signed in: say so instead of showing the signed-out pages.
      setProblem({ status: err instanceof SyncError ? err.status : undefined });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, (fbUser) => {
      const nextUid = fbUser?.uid ?? null;
      const prevUid = lastUidRef.current;

      // Token refresh for the same signed-in user: keep cache, open editors, and filters intact.
      if (hasInitializedRef.current && nextUid !== null && nextUid === prevUid) {
        return;
      }

      if (prevUid !== nextUid) {
        resetQueryCacheForAuthChange();
        dismissAllToasts();
        lastUidRef.current = nextUid;
        setUser(null);
      }
      hasInitializedRef.current = true;

      if (fbUser) {
        void loadAccount(fbUser);
      } else {
        authSeqRef.current++;
        setProblem(null);
        setUser(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [loadAccount]);

  const retry = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) return setProblem(null);
    lastUidRef.current = fbUser.uid;
    await loadAccount(fbUser);
  }, [loadAccount]);

  const signIn = useCallback(async () => {
    setLoading(true);
    try {
      // onIdTokenChanged handles clearing cache and syncing the signed-in user with /api/auth/user
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const fbErr = err as { code?: string; message?: string };
      if (fbErr.code !== "auth/popup-closed-by-user") {
        console.error("[useAuth] signIn error:", fbErr.code, fbErr.message);
        toast({
          title: "Sign-in failed",
          description:
            fbErr.code === "auth/popup-blocked"
              ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again."
              : "Please try again.",
          variant: "destructive",
        });
      }
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setLoading(true);
    try {
      resetQueryCacheForAuthChange();
      dismissAllToasts();
      lastUidRef.current = null;
      authSeqRef.current++;
      setUser(null);
      await firebaseSignOut(auth);
      setProblem(null);
    } catch (err) {
      console.error("[useAuth] signOut error:", err);
      if (auth.currentUser) setProblem({});
    } finally {
      setLoading(false);
    }
  }, []);

  return { user, loading, problem, retry, signIn, signOut, isAuthenticated: !!user };
}
