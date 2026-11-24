"""Batch + webhook: queue a board study, and receive the signed "batch.completed" webhook in Flask.

    pip install anongto flask
    ANONGTO_API_KEY=agto_... python batch_webhook.py serve        # the receiver, on :8000
    ANONGTO_API_KEY=agto_... python batch_webhook.py submit https://your-tunnel.example.com/anongto-webhook

The webhook URL must be https on a public host (use a tunnel such as cloudflared or ngrok while developing).
The receiver checks the AnonGTO-Signature header against your key's webhook secret before trusting anything.
"""

from __future__ import annotations

import os
import sys

from flask import Flask, abort, request

from anongto import Client, WebhookVerificationError, webhooks

BOARDS = ["Jh9s4d", "As7c2d", "KhQh5s", "8c7c6d", "Td9d2h", "Qs8h3c"]
RANGES = {
    "oop": "22-99, A2s-A9s, K9s+, QTs+, J9s+, T8s+, 97s+, 86s+, 75s+, 64s+, A2o-AJo, KTo+, QTo+, JTo",
    "ip": "22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 85s+, 75s+, 64s+, 54s, A2o+, K8o+, Q9o+, J9o+, T8o+, 98o",
}

client = Client()
app = Flask(__name__)
# the key's webhook secret: ANONGTO_WEBHOOK_SECRET, or read from GET /v1/account when serving
app.config["WEBHOOK_SECRET"] = os.environ.get("ANONGTO_WEBHOOK_SECRET", "")


@app.post("/anongto-webhook")
def anongto_webhook():
    try:
        # the raw bytes, exactly as sent: parsing them first would break the signature
        event = webhooks.verify(
            request.get_data(), request.headers.get("AnonGTO-Signature"), app.config["WEBHOOK_SECRET"], tolerance=300
        )
    except WebhookVerificationError as e:
        app.logger.warning("refused a webhook: %s", e)
        abort(400)

    batch = event["data"]["batch"]
    print(f"{event['type']}: {batch['id']} ({batch['done']} done, {batch['failed']} failed of {batch['total']})")
    if event["type"] == "batch.completed":
        # answer quickly in production: hand this to a worker queue instead of reading the results here
        for item in client.batch_results(batch["id"]):
            if item["status"] == "done":
                answer = item["response"]
                bet = sum(a["frequency"] for a in answer["actions"] if a["action"].startswith(("bet", "allin")))
                print(f"  #{item['index']} {answer['board']}: IP bets {bet:.0%} after a check")
            else:
                print(f"  #{item['index']} {item['status']}: {item.get('error', {}).get('code')}")
    return "", 204


def submit(webhook_url: str) -> None:
    batch = client.create_batch(
        [
            {"board": b, "pot_bb": 5.5, "stack_bb": 97.5, "ranges": RANGES, "bet_sizes": ["33%", "75%"],
             "line": ["check"], "detail": "summary"}
            for b in BOARDS
        ],
        webhook_url=webhook_url,
        metadata={"study": "BTN c-bet frequency by board"},
    )
    print("queued", batch["id"], "with", batch["total"], "requests; the webhook will say when it is done")


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "submit":
        submit(sys.argv[2])
    elif len(sys.argv) >= 2 and sys.argv[1] == "serve":
        if not app.config["WEBHOOK_SECRET"]:
            app.config["WEBHOOK_SECRET"] = client.account()["webhook_secret"] or ""
        if not app.config["WEBHOOK_SECRET"]:
            sys.exit("this key's plan has no webhooks (no webhook_secret)")
        app.run(port=int(os.environ.get("PORT", "8000")))
    else:
        print(__doc__)
