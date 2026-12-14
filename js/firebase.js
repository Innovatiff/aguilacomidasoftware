/**
 * Firebase bootstrap.
 *
 * Both apps talk to the same project (`aguilacocina-24496`): the kitchen writes
 * deliveries and payments, the farms read their own. Everything the rest of the
 * code needs from the SDK is re-exported here so the version is pinned in
 * exactly one place and screens never import a CDN URL directly.
 */

import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, updateProfile,
  sendPasswordResetEmail, browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence,
  EmailAuthProvider, reauthenticateWithCredential, updatePassword,
  initializeAuth, inMemoryPersistence,
} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
import {
  getFirestore, collection, collectionGroup, doc, getDoc, getDocs, setDoc,
  addDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy, limit,
  startAfter, serverTimestamp, Timestamp, increment, arrayUnion, arrayRemove,
  writeBatch, runTransaction as sdkTransaction, initializeFirestore, deleteField, FieldPath,
  persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  terminate, clearIndexedDbPersistence, waitForPendingWrites,
} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js';
import { t } from './lib/i18n.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyCFpk456SCzwjzvqydvBahmXuvcpW7Wx54',
  authDomain: 'aguilacocina-24496.firebaseapp.com',
  projectId: 'aguilacocina-24496',
  storageBucket: 'aguilacocina-24496.firebasestorage.app',
  messagingSenderId: '17468952649',
  appId: '1:17468952649:web:35ec19332e5be879b9af98',
  measurementId: 'G-VR467GQ1T5',
};

export const app = initializeApp(firebaseConfig);

/**
 * Offline persistence is not a nicety here. Deliveries are marked from a phone
 * in a truck on a farm road; the driver taps "entregado" with one bar of signal
 * and the write has to survive until the connection comes back.
 */
export const db = (() => {
  /*
   * A field left undefined is skipped rather than refused. Without this, one
   * missing value anywhere in a write — a bill saved years ago without a date,
   * a client with no location — makes Firestore reject the whole thing, and
   * at the counter that is a payment that does not go in.
   */
  const always = { ignoreUndefinedProperties: true };
  try {
    return initializeFirestore(app, {
      ...always,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // The browser blocks IndexedDB (private mode): in memory, same rules.
    try {
      return initializeFirestore(app, always);
    } catch {
      // Already initialised.
      return getFirestore(app);
    }
  }
})();

/*
 * Who is signed in is kept on this device, so nobody signs in every morning —
 * and it is kept in one place from the first moment.
 *
 * It used to be asked for in two steps: the sign-in was started the default
 * way (kept in the browser's database) and then told to move to the browser's
 * own storage. So every time a page opened it was copied one way, erased, and
 * copied back, and for a moment in between it was in neither place. A page
 * reloaded in that moment — an update taking over just after the app was
 * opened, a second pull to refresh — came back signed out: a delivery phone
 * asking for its activation code on a farm road, a caja asking for the
 * manager. Now the place is named when the sign-in is started, nothing is
 * moved, and whatever an earlier version left in the other place is carried
 * over once (written first, erased after).
 */
export const auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence],
    });
  } catch {
    // Already started on this page: the one there is.
    return getAuth(app);
  }
})();

export {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, updateProfile, sendPasswordResetEmail,
  EmailAuthProvider, reauthenticateWithCredential, updatePassword,
  collection, collectionGroup, doc, getDoc, getDocs, setDoc, addDoc, updateDoc,
  deleteDoc, onSnapshot, query, where, orderBy, limit, startAfter,
  serverTimestamp, Timestamp, increment, arrayUnion, arrayRemove,
  writeBatch, deleteField, FieldPath,
};

/**
 * A transaction — a change that reads before it writes.
 *
 * The same as Firestore's own, with one thing written on a failure for want
 * of internet: that nothing was saved. A plain write made offline is kept and
 * sent later, and the screens say so («se guardará al reconectar»). A
 * transaction is not: it needs the database there to read from, gives up
 * after a few tries, and leaves nothing behind — and the same words under it
 * sent a cashier away believing a balance had been corrected. `dbMessage`
 * reads the mark.
 */
export const runTransaction = (database, work, options) => sdkTransaction(database, work, options)
  .catch((error) => {
    if (error?.code === 'unavailable') { try { error.unsaved = true; } catch { /* a frozen error: said the old way */ } }
    throw error;
  });

/**
 * Creates an account without disturbing the one signed in here.
 *
 * Creating an account signs that account in — on the same sign-in, which is
 * the office's. So it is done on a second, throw-away connection that keeps
 * nothing on this computer and is closed straight after: the panel stays who
 * it was. Used to give a delivery phone its own account from Entregas →
 * Teléfonos, without a trip to the Firebase console.
 *
 * @returns {Promise<string>} the new account's uid
 */
export async function createAccount(email, password) {
  const aside = initializeApp(firebaseConfig, `aside-${Date.now()}`);
  try {
    const asideAuth = initializeAuth(aside, { persistence: inMemoryPersistence });
    const made = await createUserWithEmailAndPassword(asideAuth, email, password);
    await signOut(asideAuth).catch(() => {});
    return made.user.uid;
  } finally {
    deleteApp(aside).catch(() => {});
  }
}

/**
 * A second connection to the project that leaves nothing on this computer.
 *
 * Its sign-in is kept in memory only, and so is everything it reads: close
 * the page and both are gone, and neither was ever written to this
 * computer's disk. It is how the manager says which caja a computer is —
 * with her own account, on a machine that must not keep her account, nor the
 * list of cajas with their PINs that she is shown there.
 *
 * @returns {{ auth: object, db: object, close: Function }}
 */
export function openAside() {
  const aside = initializeApp(firebaseConfig, `aside-${Date.now()}`);
  const asideAuth = initializeAuth(aside, { persistence: inMemoryPersistence });
  const asideDb = initializeFirestore(aside, { ignoreUndefinedProperties: true, localCache: memoryLocalCache() });
  return {
    auth: asideAuth,
    db: asideDb,
    close: async () => {
      await signOut(asideAuth).catch(() => {});
      await deleteApp(aside).catch(() => {});
    },
  };
}

/**
 * Empties what this computer has kept of the database.
 *
 * A computer that ran the office before it became a caja has the office's
 * data saved on it — the browser keeps what was read, to work without
 * internet — and a caja's account must not be handed a disk full of what it
 * may not read. Whatever was still waiting to go up is given a moment first.
 *
 * The connection is closed for good by this: **the page has to be reloaded
 * straight after**. With the same site open in another window the browser
 * will not let go of the data, and this answers false; nothing is broken by
 * that, it is only not emptied.
 */
export async function forgetLocalData() {
  try {
    await Promise.race([waitForPendingWrites(db), new Promise((resolve) => { setTimeout(resolve, 3000); })]);
  } catch { /* nothing waiting that can be sent */ }
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
    return true;
  } catch {
    return false;
  }
}

/** Firestore Timestamp | Date | null -> Date | null */
export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  return null;
}

/** Snapshot -> plain object with its id, timestamps left as-is. */
/**
 * Waits for a write to reach the server, but not forever.
 *
 * With no internet — or with the day's database allowance spent — Firestore
 * keeps the change on this computer and sends it as soon as it can, and its
 * promise only settles then. A screen awaiting it would spin with the change
 * already made. So it waits a few seconds: a refusal comes back within them;
 * after that the change counts as made, and it goes up by itself.
 */
export async function saved(write, ms = 4000) {
  write.catch(() => {});
  await Promise.race([write, new Promise((resolve) => { setTimeout(resolve, ms); })]);
}

export const docData = (snap) => (snap.exists() ? { id: snap.id, ...snap.data() } : null);
export const listData = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

/** Maps Firebase auth errors onto messages a person can act on. */
export function authMessage(error) {
  const code = String(error?.code || '');
  const messages = {
    'auth/invalid-email': t('El correo no tiene un formato válido.'),
    'auth/user-disabled': t('Esta cuenta está desactivada. Contacta a la cocina.'),
    'auth/user-not-found': t('No encontramos una cuenta con ese correo.'),
    'auth/wrong-password': t('Contraseña incorrecta.'),
    'auth/invalid-credential': t('Correo o contraseña incorrectos.'),
    'auth/email-already-in-use': t('Ya existe una cuenta con ese correo.'),
    'auth/weak-password': t('La contraseña debe tener al menos 6 caracteres.'),
    'auth/too-many-requests': t('Demasiados intentos. Espera un momento e inténtalo de nuevo.'),
    'auth/network-request-failed': t('Sin conexión. Revisa tu internet.'),
    'auth/requires-recent-login': t('Por seguridad, vuelve a iniciar sesión para hacer este cambio.'),
  };
  return messages[code] || t('Algo salió mal. Inténtalo de nuevo.');
}

/**
 * What to show somebody when a write fails.
 *
 * Our own guards throw plain `Error`s already written in Spanish for the person
 * reading them — "El monto debe ser mayor a cero." — and those should be shown
 * as they are. Firestore's errors also carry a `message`, in English, written
 * for a developer: "Quota exceeded." A cashier saw that one over a customer's
 * cash. The `code` is what tells the two apart: only the SDK sets it.
 */
export const errorText = (error) =>
  (error?.code ? dbMessage(error) : (error?.message || dbMessage(error)));

/** Firestore errors, in words for the person who hit them. */

export function dbMessage(error) {
  const code = String(error?.code || '');
  if (code === 'permission-denied') return t('No tienes permiso para hacer esto.');
  if (code === 'unavailable') {
    return error.unsaved
      ? t('Sin conexión: no se guardó. Inténtalo cuando vuelva el internet.')
      : t('Sin conexión. Los cambios se guardarán al reconectar.');
  }
  if (code === 'not-found') return t('El registro ya no existe.');
  /*
   * Firestore's daily free allowance, spent. It reads as a bug at the counter —
   * "quota exceeded" over somebody's cash — when it is the base de datos
   * refusing everybody until midnight, and nothing about the payment is wrong.
   * Saying which it is decides whether the cashier retries or takes the money
   * and writes it down.
   */
  if (code === 'resource-exhausted') {
    return t('La base de datos llegó a su límite diario. Anota el pago en papel y regístralo cuando se restablezca (a medianoche). No se cobró nada.');
  }
  return t('No se pudo guardar. Inténtalo de nuevo.');
}
