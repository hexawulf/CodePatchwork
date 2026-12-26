// Stub for `@firebase/auth` used ONLY when Vite builds with `--mode e2e`.
import { auth as stubAuth, createStubUser, type StubAuth, type StubFirebaseUser } from "./firebase";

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
  const store = window.sessionStorage;
  store.setItem("e2eSignInAttempts", String(Number(store.getItem("e2eSignInAttempts")) + 1));
  const failure = store.getItem("e2eSignInFails");
  if (failure) throw Object.assign(new Error("stub"), { code: failure });
  const uid = auth._resolveSignInUid();
  const user = createStubUser(uid);
  auth._setUser(user);
  return { user };
}

export async function signOut(auth: StubAuth): Promise<void> {
  auth._setUser(null);
}

export async function reauthenticateWithPopup(
  user: StubFirebaseUser,
  _provider: unknown,
): Promise<{ user: StubFirebaseUser }> {
  if (window.sessionStorage.getItem("e2ePopupClosed")) {
    throw Object.assign(new Error("closed"), { code: "auth/popup-closed-by-user" });
  }
  return { user };
}

export async function deleteUser(_user: StubFirebaseUser): Promise<void> {
  stubAuth._setUser(null);
}
