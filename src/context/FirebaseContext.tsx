import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { auth, googleProvider, testConnection } from '../firebase';
import { checkIsFirebaseAdmin } from '../services/firestoreOrderSync';

interface FirebaseContextValue {
  firebaseUser: User | null;
  isAuthReady: boolean;
  isVerifiedFirebaseUser: boolean;
  isFirebaseAdmin: boolean;
  firestoreReachable: boolean;
  signingInGoogle: boolean;
  signInWithGoogleLiveSync: () => Promise<User | null>;
  signOutFirebase: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState(false);
  const [firestoreReachable, setFirestoreReachable] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);

  useEffect(() => {
    let active = true;
    void testConnection().then((ok) => {
      if (active) setFirestoreReachable(ok);
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setFirebaseUser(nextUser);
      setIsFirebaseAdmin(false);
      if (nextUser && nextUser.emailVerified && nextUser.email) {
        const reachable = await testConnection();
        if (!active) return;
        setFirestoreReachable(reachable);
        if (reachable && auth.currentUser?.uid === nextUser.uid) {
          const adminOk = await checkIsFirebaseAdmin(nextUser);
          if (active && auth.currentUser?.uid === nextUser.uid) {
            setIsFirebaseAdmin(adminOk);
          }
        }
      }
      if (active) setIsAuthReady(true);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const signInWithGoogleLiveSync = useCallback(async (): Promise<User | null> => {
    setSigningInGoogle(true);
    setIsFirebaseAdmin(false);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      setFirebaseUser(result.user);
      const reachable = await testConnection(true);
      setFirestoreReachable(reachable);
      if (reachable && result.user.emailVerified && result.user.email) {
        setIsFirebaseAdmin(await checkIsFirebaseAdmin(result.user));
      } else {
        setIsFirebaseAdmin(false);
      }
      return result.user;
    } finally {
      setSigningInGoogle(false);
    }
  }, []);

  const signOutFirebase = useCallback(async () => {
    await auth.signOut();
    setFirebaseUser(null);
    setIsFirebaseAdmin(false);
  }, []);

  const isVerifiedFirebaseUser = Boolean(
    isAuthReady && firebaseUser && firebaseUser.emailVerified,
  );

  return (
    <FirebaseContext.Provider
      value={{
        firebaseUser,
        isAuthReady,
        isVerifiedFirebaseUser,
        isFirebaseAdmin,
        firestoreReachable,
        signingInGoogle,
        signInWithGoogleLiveSync,
        signOutFirebase,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}
