import { json, run } from "./bullpen.ts";
import { fetchTopTraders } from "./traders.ts";
import {
  appendLog,
  appendTrade,
  CopiedTrade,
  loadSeen,
  loadTraders,
  saveSeen,
  Trader,
} from "./state.ts";
import {
  FIXED_USD_PER_TRADE,
  POLL_INTERVAL_MS,
  REFRESH_TRADERS_EVERY,
} from "./config.ts";

interface ProfileTrade {
  id?: string;
  trade_id?: string;
  tx_hash?: string;
  hash?: string;
  timestamp?: number | string;
  ts?: number | string;
  time?: number | string;
  side?: string;
  action?: string;
  type?: string;
  market_slug?: string;
  slug?: string;
  market?: { slug?: string };
  outcome?: string;
  outcome_name?: string;
  shares?: number;
  size?: number;
  amount?: number;
  amount_usd?: number;
}

interface Position {
  market_slug?: string;
  slug?: string;
  market?: { slug?: string };
  outcome?: string;
  outcome_name?: string;
  shares?: number;
  size?: number;
  amount?: number;
}

function tradeId(t: ProfileTrade): string {
  return (t.id ?? t.trade_id ?? t.tx_hash ?? t.hash ?? JSON.stringify([t.timestamp ?? t.ts ?? t.time, t.market_slug ?? t.slug, t.side ?? t.action, t.shares ?? t.size])).toString();
}

function tradeAction(t: ProfileTrade): "buy" | "sell" | null {
  const raw = (t.side ?? t.action ?? t.type ?? "").toString().toLowerCase();
  if (raw.includes("buy")) return "buy";
  if (raw.includes("sell")) return "sell";
  return null;
}

function tradeSlug(t: ProfileTrade): string | null {
  return t.market_slug ?? t.slug ?? t.market?.slug ?? null;
}

function tradeOutcome(t: ProfileTrade): string | null {
  return t.outcome ?? t.outcome_name ?? null;
}

function tradeShares(t: ProfileTrade): number | null {
  const s = t.shares ?? t.size;
  return typeof s === "number" ? s : null;
}

function findPosition(positions: Position[], slug: string, outcome: string): number {
  const p = positions.find((p) => {
    const pSlug = p.market_slug ?? p.slug ?? p.market?.slug;
    const pOutcome = p.outcome ?? p.outcome_name;
    return pSlug === slug && pOutcome?.toLowerCase() === outcome.toLowerCase();
  });
  if (!p) return 0;
  return p.shares ?? p.size ?? p.amount ?? 0;
}

async function fetchProfileTrades(address: string): Promise<ProfileTrade[]> {
  const data = await json<unknown>(["polymarket", "data", "profile", address, "--trades"]);
  if (!data) return [];
  if (Array.isArray(data)) return data as ProfileTrade[];
  const obj = data as { trades?: ProfileTrade[]; recent_trades?: ProfileTrade[] };
  return obj.trades ?? obj.recent_trades ?? [];
}

async function fetchPositions(address?: string): Promise<Position[]> {
  const args = ["polymarket", "positions"];
  if (address) args.push("--address", address);
  const data = await json<unknown>(args);
  if (!data) return [];
  if (Array.isArray(data)) return data as Position[];
  const obj = data as { positions?: Position[] };
  return obj.positions ?? [];
}

async function copyBuy(trader: Trader, slug: string, outcome: string, srcId: string) {
  const base: CopiedTrade = {
    ts: Date.now(),
    source_trader: trader.address,
    source_trade_id: srcId,
    action: "buy",
    market_slug: slug,
    outcome,
    amount_usd: FIXED_USD_PER_TRADE,
    status: "skipped",
  };
  const r = await run([
    "polymarket", "buy", slug, outcome, String(FIXED_USD_PER_TRADE),
    "--yes", "--output", "json",
  ]);
  if (r.ok) {
    const parsed = r.parsed as { order_id?: string; id?: string } | undefined;
    base.status = "executed";
    base.order_id = parsed?.order_id ?? parsed?.id;
    await appendLog(`BUY ok ${slug} ${outcome} $${FIXED_USD_PER_TRADE} from ${trader.address}`);
  } else {
    base.status = "failed";
    base.reason = (r.stderr || r.stdout).slice(0, 500);
    await appendLog(`BUY fail ${slug} ${outcome}: ${base.reason}`);
  }
  await appendTrade(base);
}

async function copySell(trader: Trader, trade: ProfileTrade, slug: string, outcome: string, srcId: string) {
  const soldShares = tradeShares(trade) ?? 0;
  const record: CopiedTrade = {
    ts: Date.now(),
    source_trader: trader.address,
    source_trade_id: srcId,
    action: "sell",
    market_slug: slug,
    outcome,
    status: "skipped",
  };

  const ourPositions = await fetchPositions();
  const ourShares = findPosition(ourPositions, slug, outcome);
  if (ourShares <= 0) {
    record.reason = "no position held";
    await appendTrade(record);
    return;
  }

  const traderPositions = await fetchPositions(trader.address);
  const traderRemaining = findPosition(traderPositions, slug, outcome);
  const traderPre = traderRemaining + soldShares;
  const sellFrac = traderPre > 0 ? soldShares / traderPre : 1;
  const ourSell = Math.min(ourShares, Math.max(0.01, ourShares * sellFrac));
  record.shares = Number(ourSell.toFixed(4));

  const r = await run([
    "polymarket", "sell", slug, outcome, record.shares.toString(),
    "--yes", "--output", "json",
  ]);
  if (r.ok) {
    const parsed = r.parsed as { order_id?: string; id?: string } | undefined;
    record.status = "executed";
    record.order_id = parsed?.order_id ?? parsed?.id;
    await appendLog(`SELL ok ${slug} ${outcome} ${record.shares} (${(sellFrac * 100).toFixed(1)}%) from ${trader.address}`);
  } else {
    record.status = "failed";
    record.reason = (r.stderr || r.stdout).slice(0, 500);
    await appendLog(`SELL fail ${slug} ${outcome}: ${record.reason}`);
  }
  await appendTrade(record);
}

async function pollTrader(trader: Trader, seen: Record<string, string[]>, firstRun: boolean) {
  const trades = await fetchProfileTrades(trader.address);
  const seenForTrader = new Set(seen[trader.address] ?? []);
  const freshIds: string[] = [];

  for (const t of trades) {
    const id = tradeId(t);
    if (seenForTrader.has(id)) continue;
    freshIds.push(id);
    if (firstRun) continue;
    const slug = tradeSlug(t);
    const outcome = tradeOutcome(t);
    const action = tradeAction(t);
    if (!slug || !outcome || !action) continue;
    try {
      if (action === "buy") await copyBuy(trader, slug, outcome, id);
      else await copySell(trader, t, slug, outcome, id);
    } catch (err) {
      await appendLog(`error copying ${action} ${slug} ${outcome}: ${String(err)}`);
      await appendTrade({
        ts: Date.now(),
        source_trader: trader.address,
        source_trade_id: id,
        action,
        market_slug: slug,
        outcome,
        status: "failed",
        reason: String(err).slice(0, 500),
      });
    }
  }

  if (freshIds.length) {
    const merged = [...seenForTrader, ...freshIds];
    seen[trader.address] = merged.slice(-500);
  }
}

async function main() {
  await appendLog(`copybot start — $${FIXED_USD_PER_TRADE}/trade, poll ${POLL_INTERVAL_MS}ms`);

  let traders = await loadTraders();
  if (traders.length === 0) traders = await fetchTopTraders();
  if (traders.length === 0) {
    await appendLog("no traders resolved — check auth and try `bullpen polymarket data leaderboard`");
  }

  const seen = await loadSeen();
  const firstRun = Object.keys(seen).length === 0;

  let cycle = 0;
  while (true) {
    if (cycle > 0 && cycle % REFRESH_TRADERS_EVERY === 0) {
      const refreshed = await fetchTopTraders();
      if (refreshed.length) traders = refreshed;
    }
    for (const trader of traders) {
      await pollTrader(trader, seen, firstRun && cycle === 0);
    }
    await saveSeen(seen);
    cycle++;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

main().catch(async (err) => {
  await appendLog(`fatal: ${String(err)}`);
  process.exit(1);
});
