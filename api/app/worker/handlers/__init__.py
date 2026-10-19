"""One module per queue kind (CONTRACT §8)."""

from app.domain.queue import Kind
from app.worker.handlers import auto_check, event_dispatch, item_import, media_probe, payout_dispatch
from app.worker.runner import Handler

HANDLERS: dict[str, Handler] = {
    Kind.item_import: item_import.handle,
    Kind.media_probe: media_probe.handle,
    Kind.auto_check: auto_check.handle,
    Kind.payout_dispatch: payout_dispatch.handle,
    Kind.event_dispatch: event_dispatch.handle,
}
