from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from statistics import fmean
from typing import Deque, Optional


@dataclass
class Signal:
    token_id: str
    side: str  # "BUY" or "SELL"
    price: float
    size: float
    reason: str


@dataclass
class MeanReversion:
    """Buy when mid dips below rolling mean by `threshold`, sell when above.

    Trades YES tokens only. Shorting is modeled as buying the opposite side
    of the book (selling YES), which requires existing inventory.
    """

    window: int
    threshold: float
    order_size_usdc: float
    min_price: float
    max_price: float
    history: dict[str, Deque[float]] = field(default_factory=dict)

    def _push(self, token_id: str, mid: float) -> None:
        buf = self.history.setdefault(token_id, deque(maxlen=self.window))
        buf.append(mid)

    def tick(
        self,
        token_id: str,
        mid: float,
        best_bid: Optional[float],
        best_ask: Optional[float],
        position_shares: float,
    ) -> Optional[Signal]:
        self._push(token_id, mid)
        buf = self.history[token_id]
        if len(buf) < self.window:
            return None

        mean = fmean(buf)
        dev = mid - mean

        if mid < self.min_price or mid > self.max_price:
            return None

        if dev <= -self.threshold and best_ask is not None:
            price = min(best_ask, self.max_price)
            size = self.order_size_usdc / price
            return Signal(
                token_id=token_id,
                side="BUY",
                price=price,
                size=size,
                reason=f"mid {mid:.3f} below mean {mean:.3f} by {dev:.3f}",
            )

        if dev >= self.threshold and best_bid is not None and position_shares > 0:
            size = min(position_shares, self.order_size_usdc / mid)
            return Signal(
                token_id=token_id,
                side="SELL",
                price=max(best_bid, self.min_price),
                size=size,
                reason=f"mid {mid:.3f} above mean {mean:.3f} by {dev:.3f}",
            )

        return None
