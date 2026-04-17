from __future__ import annotations

import logging
from typing import Optional

from py_clob_client.client import ClobClient
from py_clob_client.clob_types import ApiCreds, OrderArgs, OrderType
from py_clob_client.order_builder.constants import BUY, SELL

log = logging.getLogger(__name__)


class Clob:
    """Thin wrapper around py-clob-client with the auth dance handled."""

    def __init__(
        self,
        host: str,
        pk: str,
        chain_id: int,
        signature_type: int = 0,
        proxy_address: str = "",
    ):
        kwargs = {"host": host, "key": pk, "chain_id": chain_id}
        if proxy_address:
            kwargs["signature_type"] = signature_type
            kwargs["funder"] = proxy_address
        self.client = ClobClient(**kwargs)
        creds = self._ensure_api_creds()
        self.client.set_api_creds(creds)

    def _ensure_api_creds(self) -> ApiCreds:
        try:
            return self.client.derive_api_key()
        except Exception:
            log.info("Deriving API key failed; creating new one")
            return self.client.create_api_key()

    def midpoint(self, token_id: str) -> Optional[float]:
        try:
            resp = self.client.get_midpoint(token_id)
            return float(resp["mid"]) if "mid" in resp else None
        except Exception as e:
            log.warning("midpoint(%s) failed: %s", token_id, e)
            return None

    def best_prices(self, token_id: str) -> tuple[Optional[float], Optional[float]]:
        try:
            book = self.client.get_order_book(token_id)
            best_bid = float(book.bids[-1].price) if book.bids else None
            best_ask = float(book.asks[-1].price) if book.asks else None
            return best_bid, best_ask
        except Exception as e:
            log.warning("order book(%s) failed: %s", token_id, e)
            return None, None

    def post_limit(
        self,
        token_id: str,
        side: str,
        price: float,
        size: float,
    ) -> dict:
        args = OrderArgs(
            token_id=token_id,
            price=round(price, 3),
            size=round(size, 2),
            side=BUY if side.upper() == "BUY" else SELL,
        )
        signed = self.client.create_order(args)
        return self.client.post_order(signed, OrderType.GTC)

    def cancel_all(self, token_id: Optional[str] = None) -> dict:
        if token_id:
            return self.client.cancel_market_orders(asset_id=token_id)
        return self.client.cancel_all()

    def open_orders(self, token_id: Optional[str] = None) -> list:
        params = {"market": token_id} if token_id else None
        try:
            return self.client.get_orders(params)  # type: ignore[arg-type]
        except Exception as e:
            log.warning("open_orders failed: %s", e)
            return []
