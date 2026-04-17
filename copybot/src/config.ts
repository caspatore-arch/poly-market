import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, "..");
export const DATA_DIR = resolve(ROOT, "data");
export const TRADES_FILE = resolve(DATA_DIR, "trades.json");
export const SEEN_FILE = resolve(DATA_DIR, "seen.json");
export const TRADERS_FILE = resolve(DATA_DIR, "traders.json");
export const LOG_FILE = resolve(DATA_DIR, "copybot.log");

export const TOP_N_TRADERS = Number(process.env.COPYBOT_TOP_N ?? 10);
export const FIXED_USD_PER_TRADE = Number(process.env.COPYBOT_USD ?? 5);
export const POLL_INTERVAL_MS = Number(process.env.COPYBOT_POLL_MS ?? 30_000);
export const REFRESH_TRADERS_EVERY = Number(process.env.COPYBOT_REFRESH_TRADERS ?? 20);
export const DASHBOARD_PORT = Number(process.env.COPYBOT_PORT ?? 5173);
export const BULLPEN_BIN = process.env.BULLPEN_BIN ?? "bullpen";
