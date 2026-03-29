import { initializeApp } from 'firebase/app'
import { getAnalytics, isSupported } from 'firebase/analytics'
import { browserLocalPersistence, getAuth, setPersistence } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
}

const app = initializeApp(firebaseConfig)

if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
    isSupported().then((supported) => {
        if (supported) {
            getAnalytics(app)
        }
    })
}

export const auth = getAuth(app)
export const db = getFirestore(app)

// Keep the user signed in across browser restarts (no server session cookie needed)
void setPersistence(auth, browserLocalPersistence)
