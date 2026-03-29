- [x] Verify that the copilot-instructions.md file in the .github directory is created.
- [x] Clarify Project Requirements
- [x] Scaffold the Project
- [x] Customize the Project
- [x] Install Required Extensions (No extensions required)
- [x] Compile the Project
- [x] Create and Run Task (Skipped; npm scripts are sufficient)
- [x] Launch the Project (Skipped; waiting for user confirmation)
- [x] Ensure Documentation is Complete

ClipLite workspace details:
- Frontend: React + Vite in `web`
- Backend: Firebase Functions in `functions`
- Auth/session: Firebase Auth + server session cookie via `__session`
- Data: Firestore (`pastes` collection) + Firebase Storage
- Auto cleanup: Firestore TTL + scheduled Cloud Function
- Hosting: Firebase Hosting with `/api/**` rewrite to `api` function
