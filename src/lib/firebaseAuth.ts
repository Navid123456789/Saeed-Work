import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from './firebase';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
];

const STAFF_EMAIL_DOMAIN = 'staff.ledgergrid.app';

const provider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({ prompt: 'select_account' });

let isSigningIn = false;
// Strictly in-memory token caching — never stored in localStorage/sessionStorage
let cachedAccessToken: string | null = null;

export function normalizeStaffUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
}

export function staffUsernameToEmail(username: string): string {
  return `${normalizeStaffUsername(username)}@${STAFF_EMAIL_DOMAIN}`;
}

export function isValidStaffUsername(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  return /^[a-z0-9._-]{2,40}$/.test(clean);
}

export function isValidStaffPin(pin: string): boolean {
  return pin.trim().length >= 6 && pin.trim().length <= 32;
}

function mapStaffAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  if (code === 'auth/operation-not-allowed') {
    return 'Username & PIN login is not enabled yet. In Firebase Console → Authentication → Sign-in method, enable Email/Password and save.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'That username is already taken. Choose a different username.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid username or PIN.';
  }
  if (code === 'auth/weak-password') {
    return 'PIN must be at least 6 characters/digits.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many failed attempts. Wait a moment and try again.';
  }
  if (code === 'auth/user-disabled') {
    return 'This staff account has been disabled by the owner.';
  }
  return err instanceof Error ? err.message : 'Sign-in failed.';
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string | null) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string | null;
} | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken || null;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const staffSignIn = async (
  username: string,
  pin: string
): Promise<User> => {
  const cleanUser = normalizeStaffUsername(username);
  if (!isValidStaffUsername(cleanUser)) {
    throw new Error('Enter a valid username (2–40 letters or numbers).');
  }
  if (!isValidStaffPin(pin)) {
    throw new Error('Enter your 6+ digit PIN.');
  }

  try {
    isSigningIn = true;
    cachedAccessToken = null;
    const email = staffUsernameToEmail(cleanUser);
    const result = await signInWithEmailAndPassword(auth, email, pin.trim());
    return result.user;
  } catch (err) {
    throw new Error(mapStaffAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

/**
 * Provisions a staff Username+PIN login via a secondary Firebase App instance
 * so the Owner's primary Google session is never interrupted or signed out.
 */
export const createStaffAuthUser = async (
  username: string,
  pin: string
): Promise<{ uid: string; email: string; username: string }> => {
  const cleanUser = normalizeStaffUsername(username);
  if (!isValidStaffUsername(cleanUser)) {
    throw new Error(
      'Username must be 2–40 characters (letters, numbers, dot, underscore, or hyphen).'
    );
  }
  if (!isValidStaffPin(pin)) {
    throw new Error('PIN must be at least 6 digits or characters.');
  }

  const email = staffUsernameToEmail(cleanUser);
  const secondaryName = 'staffAccountCreator';
  const secondaryApp =
    getApps().find((a) => a.name === secondaryName) ||
    initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      email,
      pin.trim()
    );
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return { uid, email, username: cleanUser };
  } catch (err) {
    try {
      await signOut(secondaryAuth);
    } catch {
      // Ignore cleanup error
    }
    throw new Error(mapStaffAuthError(err));
  }
};

export const getAccessToken = (): string | null => cachedAccessToken;

export const clearAccessToken = () => {
  cachedAccessToken = null;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
