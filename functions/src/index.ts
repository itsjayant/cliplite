import * as admin from "firebase-admin";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as logger from "firebase-functions/logger";

admin.initializeApp();

const db = admin.firestore();
const bucket = admin.storage().bucket();
const app = express();
const router = express.Router();

const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim())
    : null;

app.use(
    cors({
        origin: allowedOrigins && allowedOrigins.length ? allowedOrigins : true,
        credentials: true,
    }),
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const MAX_SESSION_DAYS = 30;

function getSessionCookie(req: express.Request): string | null {
    return req.cookies?.__session ?? null;
}

async function requireSession(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
): Promise<void> {
    try {
        const sessionCookie = getSessionCookie(req);
        if (!sessionCookie) {
            res.status(401).json({ error: "Missing session cookie" });
            return;
        }

        const decoded = await admin
            .auth()
            .verifySessionCookie(sessionCookie, true);

        res.locals.user = decoded;
        next();
    } catch (error) {
        logger.warn("Session validation failed", error as Error);
        res.status(401).json({ error: "Invalid session" });
    }
}

router.get("/health", (_req, res) => {
    res.json({ ok: true, service: "cliplite-api" });
});

router.post("/sessionLogin", async (req, res) => {
    try {
        const idToken = String(req.body?.idToken ?? "").trim();
        const rememberDays = Number(req.body?.rememberDays ?? 7);

        if (!idToken) {
            res.status(400).json({ error: "idToken is required" });
            return;
        }

        const boundedDays = Number.isFinite(rememberDays)
            ? Math.min(Math.max(rememberDays, 1), MAX_SESSION_DAYS)
            : 7;

        const expiresIn = boundedDays * 24 * 60 * 60 * 1000;
        const sessionCookie = await admin.auth().createSessionCookie(idToken, {
            expiresIn,
        });

        res.cookie("__session", sessionCookie, {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            maxAge: expiresIn,
            path: "/",
        });

        res.json({ ok: true, expiresIn, rememberDays: boundedDays });
    } catch (error) {
        logger.error("sessionLogin failed", error as Error);
        res.status(401).json({ error: "Unable to create session" });
    }
});

router.post("/sessionLogout", requireSession, async (req, res) => {
    try {
        const decoded = res.locals.user as admin.auth.DecodedIdToken;
        await admin.auth().revokeRefreshTokens(decoded.uid);

        res.clearCookie("__session", {
            httpOnly: true,
            secure: true,
            sameSite: "lax",
            path: "/",
        });

        res.json({ ok: true });
    } catch (error) {
        logger.error("sessionLogout failed", error as Error);
        res.status(500).json({ error: "Unable to logout" });
    }
});

router.get("/sessionMe", requireSession, async (_req, res) => {
    const decoded = res.locals.user as admin.auth.DecodedIdToken;
    res.json({
        uid: decoded.uid,
        email: decoded.email ?? null,
        emailVerified: decoded.email_verified ?? false,
    });
});

app.use(router);
app.use("/api", router);

export const api = onRequest({ region: "us-central1" }, app);

export const cleanupExpiredPastes = onSchedule(
    {
        schedule: "every 24 hours",
        region: "us-central1",
        timeZone: "UTC",
    },
    async () => {
        const now = admin.firestore.Timestamp.now();
        const snapshot = await db
            .collection("pastes")
            .where("expiresAt", "<=", now)
            .limit(500)
            .get();

        if (snapshot.empty) {
            logger.info("cleanupExpiredPastes: no expired documents");
            return;
        }

        const batch = db.batch();
        const filePaths: string[] = [];

        snapshot.docs.forEach((doc) => {
            const data = doc.data() as { storagePath?: string };
            if (data.storagePath) {
                filePaths.push(data.storagePath);
            }
            batch.delete(doc.ref);
        });

        await batch.commit();

        await Promise.all(
            filePaths.map(async (path) => {
                try {
                    await bucket.file(path).delete({ ignoreNotFound: true });
                } catch (error) {
                    logger.warn(`Failed deleting storage object: ${path}`, error as Error);
                }
            }),
        );

        logger.info("cleanupExpiredPastes completed", {
            deletedDocuments: snapshot.size,
            deletedFiles: filePaths.length,
        });
    },
);
