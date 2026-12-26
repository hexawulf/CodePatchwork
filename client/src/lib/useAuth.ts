import { useState, useEffect, useCallback, useRef } from "react";
import {
  onIdTokenChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "@firebase/auth";
import { auth, googleProvider } from "./firebase";
import { resetQueryCacheForAuthChange } from "./queryClient";
import { dismissAllToasts } from "@/hooks/use-toast";

export interface AppUser {
  id: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

async function syncBackendUser(idToken: string): Promise<AppUser | null> {
  const res = await fetch("/api/auth/user", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });

  if (!res.ok) {
    console.error("[useAuth] /api/auth/user failed:", res.status);
    return null;
  }
  return (await res.json()) as AppUser;
}

export function useAuth() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const lastUidRef = useRef<string | null>(null);
  const hasInitializedRef = useRef(false);
  const authSeqRef = useRef(0);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (fbUser) => {
      const nextUid = fbUser?.uid ?? null;
      const prevUid = lastUidRef.current;

      // Token refresh for the same signed-in user: keep cache, open editors, and filters intact.
      if (hasInitializedRef.current && nextUid !== null && nextUid === prevUid) {
        return;
      }

      const seq = ++authSeqRef.current;
      const userChanged = prevUid !== nextUid;

      if (userChanged) {
        resetQueryCacheForAuthChange();
        dismissAllToasts();
        lastUidRef.current = nextUid;
        if (fbUser) setLoading(true);
        setUser(null);
      }
      hasInitializedRef.current = true;

      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken(true);
          const synced = await syncBackendUser(idToken);
          if (seq !== authSeqRef.current) return;
          resetQueryCacheForAuthChange();
          if (!synced) {
            lastUidRef.current = null;
          }
          setUser(synced);
        } catch (e) {
          if (seq !== authSeqRef.current) return;
          console.error("[useAuth] error during auth flow:", e);
          resetQueryCacheForAuthChange();
          lastUidRef.current = null;
          setUser(null);
        }
      } else {
        if (seq !== authSeqRef.current) return;
        setUser(null);
      }

      if (seq === authSeqRef.current) {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const signIn = useCallback(async () => {
    setLoading(true);
    try {
      // onIdTokenChanged handles clearing cache and syncing the signed-in user with /api/auth/user
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const fbErr = err as { code?: string; message?: string };
      if (fbErr.code !== "auth/popup-closed-by-user") {
        console.error("[useAuth] signIn error:", fbErr.code, fbErr.message);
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
      setUser(null);
      await firebaseSignOut(auth);
    } catch (err) {
      console.error("[useAuth] signOut error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  return { user, loading, signIn, signOut, isAuthenticated: !!user };
}
