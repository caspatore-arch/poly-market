import { promises as fs } from "node:fs";
import { dirname } from "node:path";
import { DATA_DIR, LOG_FILE, SEEN_FILE, TRADERS_FILE, TRADES_FILE } from "./config.ts";

export type TradeAction = "buy" | "sell";
export type TradeStatus = "executed" | "failed" | "skipped";

export interface CopiedTrade {
  ts: number;
  source_trader: string;
  source_trade_id?: string;
  action: TradeAction;
  market_slug: string;
  outcome: string;
  amount_usd?: number;
  shares?: number;
  status: TradeStatus;
  reason?: string;
  order_id?: string;
}

export interface Trader {
  address: string;
  pnl_week?: number;
  volume_week?: number;
  nickname?: string;
}

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(path, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function writeJson(path: string, value: unknown) {
  await ensureDir();
  await fs.mkdir(dirname(path), { recursive: true });
  const tmp = path + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(value, null, 2));
  await fs.rename(tmp, path);
}

export async function appendLog(line: string) {
  await ensureDir();
  await fs.appendFile(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`);
}

export async function loadTrades(): Promise<CopiedTrade[]> {
  return readJson<CopiedTrade[]>(TRADES_FILE, []);
}

export async function saveTrades(trades: CopiedTrade[]) {
  await writeJson(TRADES_FILE, trades);
}

export async function appendTrade(trade: CopiedTrade) {
  const all = await loadTrades();
  all.push(trade);
  await saveTrades(all);
}

export async function loadSeen(): Promise<Record<string, string[]>> {
  return readJson(SEEN_FILE, {});
}

export async function saveSeen(seen: Record<string, string[]>) {
  await writeJson(SEEN_FILE, seen);
}

export async function loadTraders(): Promise<Trader[]> {
  return readJson<Trader[]>(TRADERS_FILE, []);
}

export async function saveTraders(traders: Trader[]) {
  await writeJson(TRADERS_FILE, traders);
}
