from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass, field
from typing import Dict


STATE_PATH = "state.json"


@dataclass
class Position:
    shares: float = 0.0
    cost_usdc: float = 0.0  # total USDC spent acquiring current shares

    @property
    def avg_cost(self) -> float:
        return (self.cost_usdc / self.shares) if self.shares > 0 else 0.0


@dataclass
class RiskBook:
    max_position_usdc: float
    max_daily_loss_usdc: float
    positions: Dict[str, Position] = field(default_factory=dict)
    realized_pnl: float = 0.0
    day_start_ts: float = field(default_factory=lambda: time.time())
    day_start_pnl: float = 0.0

    @classmethod
    def load(cls, max_position_usdc: float, max_daily_loss_usdc: float) -> "RiskBook":
        if os.path.exists(STATE_PATH):
            with open(STATE_PATH) as f:
                data = json.load(f)
            book = cls(
                max_position_usdc=max_position_usdc,
                max_daily_loss_usdc=max_daily_loss_usdc,
                positions={
                    k: Position(**v) for k, v in data.get("positions", {}).items()
                },
                realized_pnl=data.get("realized_pnl", 0.0),
                day_start_ts=data.get("day_start_ts", time.time()),
                day_start_pnl=data.get("day_start_pnl", 0.0),
            )
            book._maybe_roll_day()
            return book
        return cls(max_position_usdc, max_daily_loss_usdc)

    def save(self) -> None:
        with open(STATE_PATH, "w") as f:
            json.dump(
                {
                    "positions": {
                        k: {"shares": p.shares, "cost_usdc": p.cost_usdc}
                        for k, p in self.positions.items()
                    },
                    "realized_pnl": self.realized_pnl,
                    "day_start_ts": self.day_start_ts,
                    "day_start_pnl": self.day_start_pnl,
                },
                f,
            )

    def _maybe_roll_day(self) -> None:
        if time.time() - self.day_start_ts > 86400:
            self.day_start_ts = time.time()
            self.day_start_pnl = self.realized_pnl

    def position(self, token_id: str) -> Position:
        return self.positions.setdefault(token_id, Position())

    def can_buy(self, token_id: str, price: float, size: float) -> tuple[bool, str]:
        self._maybe_roll_day()
        daily_loss = self.day_start_pnl - self.realized_pnl
        if daily_loss >= self.max_daily_loss_usdc:
            return False, f"daily loss limit hit ({daily_loss:.2f})"
        pos = self.position(token_id)
        projected = pos.cost_usdc + price * size
        if projected > self.max_position_usdc:
            return False, f"would exceed max position ({projected:.2f})"
        return True, ""

    def can_sell(self, token_id: str, size: float) -> tuple[bool, str]:
        pos = self.position(token_id)
        if pos.shares < size - 1e-9:
            return False, f"insufficient inventory ({pos.shares:.2f} < {size:.2f})"
        return True, ""

    def record_fill(self, token_id: str, side: str, price: float, size: float) -> None:
        pos = self.position(token_id)
        if side == "BUY":
            pos.cost_usdc += price * size
            pos.shares += size
        else:
            avg = pos.avg_cost
            self.realized_pnl += (price - avg) * size
            pos.shares = max(0.0, pos.shares - size)
            pos.cost_usdc = pos.shares * avg
        self.save()
