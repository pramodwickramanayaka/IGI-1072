export { initializeApp } from 'firebase/app';
export {
  initializeAuth, indexedDBLocalPersistence, inMemoryPersistence, setPersistence, onAuthStateChanged, getIdToken, connectAuthEmulator,
  signInAnonymously, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, signOut,
  reauthenticateWithCredential, EmailAuthProvider, deleteUser,
} from 'firebase/auth';
export {
  getDatabase, forceWebSockets, ref, get, set, update, remove, push, onValue, onChildAdded, onDisconnect, serverTimestamp, increment,
  goOffline, goOnline, connectDatabaseEmulator,
} from 'firebase/database';
