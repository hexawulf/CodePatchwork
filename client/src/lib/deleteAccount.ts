import { deleteUser, reauthenticateWithPopup, signOut } from "@firebase/auth";
import { DELETE_ACCOUNT_PHRASE } from "@shared/limits";
import { auth, googleProvider } from "@/lib/firebase";
import { apiRequest } from "@/lib/queryClient";

/**
 * Delete the signed-in account. Google asks for the account again first, because the server accepts
 * only a recent sign-in. The data goes first: without the Firebase account nobody could delete it.
 */
export async function deleteAccount(): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new Error("Not signed in");
  await reauthenticateWithPopup(fbUser, googleProvider);
  await fbUser.getIdToken(true);
  await apiRequest("DELETE", "/api/auth/me", { confirm: DELETE_ACCOUNT_PHRASE });
  try {
    await deleteUser(fbUser);
  } catch (err) {
    // The data is gone. What is left in Firebase is a sign-in record without content.
    console.error("[deleteAccount] Firebase account not removed:", err);
    await signOut(auth);
  }
}
