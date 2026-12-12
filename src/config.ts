// "?." because vite.config.ts also imports this file, and import.meta.env is undefined there
export const APP_NAME = import.meta.env?.VITE_APP_NAME ?? "SegreGo";
export const TIMEZONE = "Asia/Manila";
export const CREW_EMAIL_DOMAIN = "crew.example.com";
export const SYNC_INTERVAL_MS = 30_000;
export const SYNC_BATCH_SIZE = 50;
export const PHOTO_MAX_MB = 0.1;
export const PHOTO_MAX_DIMENSION = 1024;
export const UNDO_WINDOW_MS = 10_000;
export const SMS_REFERENCE_PRICE_PHP = 0.56;
