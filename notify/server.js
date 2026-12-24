import { createServer } from "node:http";
import { Storage } from "@google-cloud/storage";
import { createRemoteJWKSet, jwtVerify } from "jose";
import webPush from "web-push";
import { createApp } from "./app.js";
import { createFirebaseVerifier } from "./auth.js";
import { createGcsStore } from "./storage.js";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("INVALID_CONFIGURATION");
  return value;
}

try {
  const port = Number(process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("INVALID_CONFIGURATION");
  const allowedOrigins = required("ALLOWED_ORIGINS").split(",").map((origin) => origin.trim()).filter(Boolean);
  if (!allowedOrigins.length || allowedOrigins.some((origin) => !/^https?:$/.test(new URL(origin).protocol)
      || new URL(origin).origin !== origin)) throw new Error("INVALID_CONFIGURATION");
  const vapidPublicKey = required("VAPID_PUBLIC_KEY");
  webPush.setVapidDetails(required("VAPID_SUBJECT"), vapidPublicKey, required("VAPID_PRIVATE_KEY"));
  const app = createApp({
    store: createGcsStore(new Storage().bucket(required("NOTIFY_BUCKET"))),
    sendPush: (subscription, payload, options) => webPush.sendNotification(subscription, payload, { ...options, timeout: 10_000 }),
    verifyFirebase: createFirebaseVerifier({
      projectId: required("FIREBASE_PROJECT_ID"), createRemoteJWKSet, jwtVerify,
    }),
    ownerEmail: required("NOTIFY_OWNER_EMAIL"),
    ingestToken: required("NOTIFY_INGEST_TOKEN"),
    allowedOrigins,
    vapidPublicKey,
  });
  createServer({ requestTimeout: 30_000 }, app)
    .on("error", () => {
      console.error(JSON.stringify({ status: "startup_failed", statusCode: 500 }));
      process.exitCode = 1;
    })
    .listen(port, "0.0.0.0");
} catch {
  console.error(JSON.stringify({ status: "startup_failed", statusCode: 500 }));
  process.exitCode = 1;
}
