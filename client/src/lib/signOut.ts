import { clearStateOnSignOut } from './clientStateOwner';

/**
 * Sign out here and forget this person on this browser. Their account keeps what
 * they saved. The page loads fresh, so nothing of theirs is left in memory either.
 */
export async function signOut(): Promise<void> {
  if (!window.confirm('Sign out? Anything not saved to your account is removed from this browser.')) return;
  const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => null);
  if (!response?.ok) {
    window.alert('Could not sign out. Check your connection and try again.');
    return;
  }
  localStorage.removeItem('authToken');
  localStorage.removeItem('authUserId');
  clearStateOnSignOut();
  window.location.assign('/');
}
