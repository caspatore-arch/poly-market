import { json } from "./bullpen.ts";
import { appendLog, saveTraders, Trader } from "./state.ts";
import { TOP_N_TRADERS } from "./config.ts";

interface LeaderboardEntry {
  address?: string;
  wallet?: string;
  user_address?: string;
  pnl?: number;
  pnl_usd?: number;
  profit?: number;
  volume?: number;
  volume_usd?: number;
  nickname?: string;
  username?: string;
  name?: string;
}

function pick(entry: LeaderboardEntry): Trader | null {
  const address = entry.address ?? entry.wallet ?? entry.user_address;
  if (!address) return null;
  const pnl = entry.pnl ?? entry.pnl_usd ?? entry.profit;
  const volume = entry.volume ?? entry.volume_usd;
  return {
    address: address.toLowerCase(),
    pnl_week: typeof pnl === "number" ? pnl : undefined,
    volume_week: typeof volume === "number" ? volume : undefined,
    nickname: entry.nickname ?? entry.username ?? entry.name,
  };
}

export async function fetchTopTraders(): Promise<Trader[]> {
  const data = await json<unknown>([
    "polymarket", "data", "leaderboard",
    "--period", "week",
    "--limit", "50",
  ]);
  if (!data) {
    await appendLog("leaderboard fetch failed");
    return [];
  }
  const list: LeaderboardEntry[] = Array.isArray(data)
    ? (data as LeaderboardEntry[])
    : ((data as { traders?: LeaderboardEntry[]; leaderboard?: LeaderboardEntry[] }).traders
      ?? (data as { leaderboard?: LeaderboardEntry[] }).leaderboard
      ?? []);
  const traders = list
    .map(pick)
    .filter((t): t is Trader => t !== null)
    .filter((t) => (t.volume_week ?? 0) > 0)
    .sort((a, b) => (b.pnl_week ?? 0) - (a.pnl_week ?? 0))
    .slice(0, TOP_N_TRADERS);
  await saveTraders(traders);
  await appendLog(`selected ${traders.length} traders: ${traders.map((t) => t.address).join(", ")}`);
  return traders;
}
