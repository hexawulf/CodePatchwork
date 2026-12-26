// Stub for `@firebase/auth` used ONLY when Vite builds with `--mode e2e`.
import { createStubUser, type StubAuth, type StubFirebaseUser } from "./firebase";

export class GoogleAuthProvider {
  providerId = "google.com";
}

export function getAuth(): never {
  throw new Error("getAuth should not be called directly in e2e stub mode");
}

export function onAuthStateChanged(
  auth: StubAuth,
  callback: (user: StubFirebaseUser | null) => void,
): () => void {
  auth._listeners.add(callback);
  queueMicrotask(() => {
    if (auth._listeners.has(callback)) {
      callback(auth.currentUser);
    }
  });
  return () => {
    auth._listeners.delete(callback);
  };
}

export const onIdTokenChanged = onAuthStateChanged;

export async function signInWithPopup(
  auth: StubAuth,
  _provider: unknown,
): Promise<{ user: StubFirebaseUser }> {
  const uid = auth._resolveSignInUid();
  const user = createStubUser(uid);
  auth._setUser(user);
  return { user };
}

export async function signOut(auth: StubAuth): Promise<void> {
  auth._setUser(null);
}
