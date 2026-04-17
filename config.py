import os
from dataclasses import dataclass, field
from typing import List

from dotenv import load_dotenv

load_dotenv()


def _env(name: str, default: str | None = None, required: bool = False) -> str:
    val = os.getenv(name, default)
    if required and not val:
        raise RuntimeError(f"Missing required env var: {name}")
    return val  # type: ignore[return-value]


def _as_bool(v: str) -> bool:
    return str(v).strip().lower() in {"1", "true", "yes", "y", "on"}


@dataclass
class Config:
    pk: str
    clob_host: str
    chain_id: int
    proxy_address: str
    signature_type: int
    token_ids: List[str]
    order_size_usdc: float
    max_position_usdc: float
    max_daily_loss_usdc: float
    mean_window: int
    reversion_threshold: float
    min_price: float
    max_price: float
    poll_interval_sec: int
    dry_run: bool

    @classmethod
    def load(cls) -> "Config":
        ids = [t.strip() for t in _env("TOKEN_IDS", "").split(",") if t.strip()]
        if not ids:
            raise RuntimeError("TOKEN_IDS must list at least one CLOB token id")
        return cls(
            pk=_env("PK", required=True),
            clob_host=_env("CLOB_HOST", "https://clob.polymarket.com"),
            chain_id=int(_env("CHAIN_ID", "137")),
            proxy_address=_env("POLY_PROXY_ADDRESS", "") or "",
            signature_type=int(_env("SIGNATURE_TYPE", "0")),
            token_ids=ids,
            order_size_usdc=float(_env("ORDER_SIZE_USDC", "5")),
            max_position_usdc=float(_env("MAX_POSITION_USDC", "50")),
            max_daily_loss_usdc=float(_env("MAX_DAILY_LOSS_USDC", "20")),
            mean_window=int(_env("MEAN_WINDOW", "30")),
            reversion_threshold=float(_env("REVERSION_THRESHOLD", "0.03")),
            min_price=float(_env("MIN_PRICE", "0.05")),
            max_price=float(_env("MAX_PRICE", "0.95")),
            poll_interval_sec=int(_env("POLL_INTERVAL_SEC", "15")),
            dry_run=_as_bool(_env("DRY_RUN", "true")),
        )
