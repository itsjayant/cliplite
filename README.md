# ClipLite

ClipLite is a lightweight clipboard manager web app that supports:
- Long-lived cookie sessions (7 or 30 days)
- Firebase Auth
- Text snippets and small file/image pastes
- Weekly or monthly auto-destruct policies
- Firebase Hosting + Cloud Functions deployment

## Project Structure

- `web`: React + Vite frontend
- `functions`: Firebase Functions API + scheduled cleanup
- `firestore.rules`, `storage.rules`: Security rules
- `firebase.json`: Hosting/functions/emulators config

## Prerequisites

- Node.js 20+
- Firebase CLI (`npm i -g firebase-tools`)
- A Firebase project with Auth, Firestore, and Storage enabled

## Setup

1. Set your Firebase project in `.firebaserc`.
2. Copy env template:
   - `cp web/.env.example web/.env`
3. Fill `web/.env` with your Firebase client config values.
4. Install and build:
   - `cd web && npm install && npm run build`
   - `cd ../functions && npm install && npm run build`

## Run Locally (Emulators)

1. Build frontend and functions first.
2. From project root:
   - `firebase emulators:start`

Frontend runs at http://localhost:5000 (Hosting emulator).

## Deploy

1. Build frontend and functions.
2. Deploy:
   - `firebase deploy`

## Notes

- Session cookies are set by the API route `/api/sessionLogin` and cleared by `/api/sessionLogout`.
- Use Firestore TTL (configured in `firestore.indexes.json`) plus the scheduled function for Storage object cleanup.
- Upload limits are enforced in UI defaults:
  - Text: 20k chars
  - File: 5 MB
  - Image: 2 MB
