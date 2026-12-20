import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";

export interface FirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface FirebaseInitStatus {
  configured: boolean;
  app: FirebaseApp | null;
  auth: Auth | null;
  error: string | null;
}

const PLACEHOLDER_RX = /^(your[_-]|1:000000000000:web:your_app_id)/i;
const FORBIDDEN_ADMIN_KEY_RX =
  /(BEGIN PRIVATE KEY|firebase-adminsdk|service_account|private_key_id)/i;

export function readFirebaseEnvConfig(
  env: Record<string, string | undefined> = import.meta.env
): FirebaseEnvConfig {
  return {
    apiKey: (env.VITE_FIREBASE_API_KEY ?? "").trim(),
    authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN ?? "").trim(),
    projectId: (env.VITE_FIREBASE_PROJECT_ID ?? "").trim(),
    storageBucket: (env.VITE_FIREBASE_STORAGE_BUCKET ?? "").trim(),
    messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? "").trim(),
    appId: (env.VITE_FIREBASE_APP_ID ?? "").trim()
  };
}

export function validateFirebaseConfig(config: FirebaseEnvConfig): {
  valid: boolean;
  error: string | null;
} {
  const combined = Object.values(config).join(" ");
  if (FORBIDDEN_ADMIN_KEY_RX.test(combined)) {
    return {
      valid: false,
      error:
        "Security error: Firebase Admin SDK or private key material must never be included in frontend environment variables."
    };
  }

  const missing: string[] = [];
  if (!config.apiKey || PLACEHOLDER_RX.test(config.apiKey)) missing.push("VITE_FIREBASE_API_KEY");
  if (!config.authDomain || PLACEHOLDER_RX.test(config.authDomain))
    missing.push("VITE_FIREBASE_AUTH_DOMAIN");
  if (!config.projectId || PLACEHOLDER_RX.test(config.projectId))
    missing.push("VITE_FIREBASE_PROJECT_ID");
  if (!config.appId || PLACEHOLDER_RX.test(config.appId)) missing.push("VITE_FIREBASE_APP_ID");

  if (missing.length > 0) {
    return {
      valid: false,
      error: `Firebase configuration is incomplete (missing ${missing.join(", ")}).`
    };
  }

  return { valid: true, error: null };
}

let cachedStatus: FirebaseInitStatus | null = null;
let cachedSignature: string | null = null;

export function getFirebaseClientStatus(
  env: Record<string, string | undefined> = import.meta.env
): FirebaseInitStatus {
  const config = readFirebaseEnvConfig(env);
  const validation = validateFirebaseConfig(config);
  const sig = JSON.stringify(config);

  if (cachedStatus && cachedSignature === sig) {
    return cachedStatus;
  }

  if (!validation.valid) {
    const status: FirebaseInitStatus = {
      configured: false,
      app: null,
      auth: null,
      error: validation.error
    };
    cachedStatus = status;
    cachedSignature = sig;
    return status;
  }

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(config);
    const auth = getAuth(app);
    const status: FirebaseInitStatus = {
      configured: true,
      app,
      auth,
      error: null
    };
    cachedStatus = status;
    cachedSignature = sig;
    return status;
  } catch (err: unknown) {
    const status: FirebaseInitStatus = {
      configured: false,
      app: null,
      auth: null,
      error:
        err instanceof Error
          ? `Failed to initialize Firebase: ${err.message}`
          : "Failed to initialize Firebase."
    };
    cachedStatus = status;
    cachedSignature = sig;
    return status;
  }
}

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}
