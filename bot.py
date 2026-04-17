from __future__ import annotations

import logging
import signal
import sys
import time

from clob import Clob
from config import Config
from risk import RiskBook
from strategy import MeanReversion, Signal

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("polybot")


class Bot:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.clob = Clob(
            host=cfg.clob_host,
            pk=cfg.pk,
            chain_id=cfg.chain_id,
            signature_type=cfg.signature_type,
            proxy_address=cfg.proxy_address,
        )
        self.risk = RiskBook.load(cfg.max_position_usdc, cfg.max_daily_loss_usdc)
        self.strategy = MeanReversion(
            window=cfg.mean_window,
            threshold=cfg.reversion_threshold,
            order_size_usdc=cfg.order_size_usdc,
            min_price=cfg.min_price,
            max_price=cfg.max_price,
        )
        self._stop = False

    def stop(self, *_):
        log.info("shutdown requested")
        self._stop = True

    def _act(self, sig: Signal) -> None:
        if sig.side == "BUY":
            ok, why = self.risk.can_buy(sig.token_id, sig.price, sig.size)
        else:
            ok, why = self.risk.can_sell(sig.token_id, sig.size)
        if not ok:
            log.info("skip %s %s: %s", sig.side, sig.token_id[:10], why)
            return

        log.info(
            "signal %s %s %.2f @ %.3f (%s)",
            sig.side,
            sig.token_id[:10],
            sig.size,
            sig.price,
            sig.reason,
        )

        if self.cfg.dry_run:
            log.info("DRY_RUN: not submitting")
            self.risk.record_fill(sig.token_id, sig.side, sig.price, sig.size)
            return

        try:
            resp = self.clob.post_limit(sig.token_id, sig.side, sig.price, sig.size)
            log.info("order response: %s", resp)
            if resp.get("success") or resp.get("status") in {"matched", "live"}:
                self.risk.record_fill(sig.token_id, sig.side, sig.price, sig.size)
        except Exception as e:
            log.exception("order submission failed: %s", e)

    def _tick(self) -> None:
        for tid in self.cfg.token_ids:
            mid = self.clob.midpoint(tid)
            if mid is None:
                continue
            bid, ask = self.clob.best_prices(tid)
            pos = self.risk.position(tid).shares
            sig = self.strategy.tick(tid, mid, bid, ask, pos)
            if sig:
                self._act(sig)

    def run(self) -> None:
        signal.signal(signal.SIGINT, self.stop)
        signal.signal(signal.SIGTERM, self.stop)
        log.info(
            "starting bot; markets=%d dry_run=%s",
            len(self.cfg.token_ids),
            self.cfg.dry_run,
        )
        while not self._stop:
            try:
                self._tick()
            except Exception as e:
                log.exception("tick error: %s", e)
            for _ in range(self.cfg.poll_interval_sec):
                if self._stop:
                    break
                time.sleep(1)
        log.info("exited cleanly")


def main() -> int:
    cfg = Config.load()
    Bot(cfg).run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
