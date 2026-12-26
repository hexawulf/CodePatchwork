// Client-side Firebase stub used ONLY when Vite builds with `--mode e2e`.
// Signs in the user named by `?e2eAuth=<uid>` (persisted in sessionStorage for
// in-tab navigation) and mints an unsigned JWT accepted by firebase-admin ONLY
// when the test server runs with FIREBASE_AUTH_EMULATOR_HOST in NODE_ENV=test.

const STORAGE_KEY = "e2eAuthUser";
const PENDING_SIGNIN_KEY = "e2ePendingSignInUser";

export interface StubFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: null;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

type AuthListener = (user: StubFirebaseUser | null) => void;

function base64UrlEncode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function mintUnsignedIdToken(uid: string): string {
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || "codepatchwork-ci";
  const now = Math.floor(Date.now() / 1000);
  const displayName = uid.charAt(0).toUpperCase() + uid.slice(1);
  const header = { alg: "none", typ: "JWT" };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: uid,
    user_id: uid,
    uid,
    auth_time: now,
    iat: now,
    exp: now + 3600,
    email: `${uid}@example.test`,
    email_verified: true,
    name: displayName,
    firebase: {},
  };
  return `${base64UrlEncode(header)}.${base64UrlEncode(payload)}.`;
}

export function createStubUser(uid: string): StubFirebaseUser {
  const displayName = uid.charAt(0).toUpperCase() + uid.slice(1);
  return {
    uid,
    email: `${uid}@example.test`,
    displayName,
    photoURL: null,
    async getIdToken() {
      return mintUnsignedIdToken(uid);
    },
  };
}

function resolveInitialUser(): StubFirebaseUser | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const paramUid = params.get("e2eAuth");
  if (paramUid !== null) {
    const trimmed = paramUid.trim();
    if (!trimmed || trimmed === "none" || trimmed === "signedout") {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    window.sessionStorage.setItem(STORAGE_KEY, trimmed);
    return createStubUser(trimmed);
  }
  const saved = window.sessionStorage.getItem(STORAGE_KEY);
  return saved ? createStubUser(saved) : null;
}

export interface StubAuth {
  currentUser: StubFirebaseUser | null;
  _listeners: Set<AuthListener>;
  _setUser: (user: StubFirebaseUser | null) => void;
  _resolveSignInUid: () => string;
}

const listeners = new Set<AuthListener>();

export const auth: StubAuth = {
  currentUser: resolveInitialUser(),
  _listeners: listeners,
  _setUser(user: StubFirebaseUser | null) {
    auth.currentUser = user;
    if (typeof window !== "undefined") {
      if (user) {
        window.sessionStorage.setItem(STORAGE_KEY, user.uid);
      } else {
        window.sessionStorage.removeItem(STORAGE_KEY);
        const url = new URL(window.location.href);
        if (url.searchParams.has("e2eAuth")) {
          url.searchParams.delete("e2eAuth");
          window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
      }
    }
    for (const listener of [...listeners]) {
      listener(user);
    }
  },
  _resolveSignInUid() {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const pendingParam = params.get("e2eSignInAs");
      if (pendingParam?.trim()) return pendingParam.trim();
      const pendingStorage = window.sessionStorage.getItem(PENDING_SIGNIN_KEY);
      if (pendingStorage?.trim()) return pendingStorage.trim();
    }
    return "alice";
  },
};

export const googleProvider = { providerId: "google.com" };

if (typeof window !== "undefined") {
  window.addEventListener("e2e:token-refresh", () => {
    if (!auth.currentUser) return;
    const refreshed = createStubUser(auth.currentUser.uid);
    auth.currentUser = refreshed;
    for (const listener of [...listeners]) {
      listener(refreshed);
    }
  });
  window.addEventListener("e2e:switch-user", (event) => {
    const uid = (event as CustomEvent<string | null>).detail;
    auth._setUser(uid ? createStubUser(uid) : null);
  });
}
