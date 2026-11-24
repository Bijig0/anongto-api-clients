"""Live smoke test against a running server: ANONGTO_BASE_URL=http://127.0.0.1:28001 ANONGTO_API_KEY=agto_... python scripts/smoke_live.py"""

from __future__ import annotations

import sys
import time

from anongto import AnonGTOError, Client, InvalidRequestError

SPOT = {"board": "Jh9s4d", "pot_bb": 5.5, "stack_bb": 97.5,
        "ranges": {"oop": "22-99, A2s-A9s, K9s+", "ip": "22+, A2s+, K2s+, ATo+"}, "bet_sizes": ["33%", "75%"]}
results: list[tuple[str, bool, str]] = []


def check(name: str, fn) -> None:
    t = time.perf_counter()
    try:
        detail = fn()
        results.append((name, True, str(detail)))
    except Exception as e:  # noqa: BLE001
        results.append((name, False, f"{type(e).__name__}: {e}"))
    print(f"{'PASS' if results[-1][1] else 'FAIL'}  {name} ({(time.perf_counter() - t) * 1000:.0f} ms)  {results[-1][2][:140]}")


with Client() as c:
    print("base", c.base_url)

    def solve():
        a = c.solve(**SPOT, detail="summary")
        assert a["street"] == "flop" and a["actions"], a
        assert c.last_quota and c.last_quota.limit, c.last_quota
        return f"{a['to_act']} {[(x['action'], x['frequency']) for x in a['actions']]} quota={c.last_quota.remaining}/{c.last_quota.limit}"

    def bad_range():
        try:
            c.solve(**{**SPOT, "ranges": {"oop": "AX", "ip": "22+"}})
        except InvalidRequestError as e:
            return f"{e.status} {e.code}"
        raise AssertionError("no error")

    def account():
        a = c.account()
        assert a["key"]["prefix"].startswith("agto_") and a["limits"]["per_day"] > 0
        return f"tier={a['key']['tier']} used={a['usage']['today']['used']}/{a['limits']['per_day']} webhooks={a['limits']['webhooks']}"

    def batch():
        b = c.create_batch([{**SPOT, "detail": "summary"}, {**SPOT, "board": "As7c2d", "line": ["check"], "detail": "summary"}],
                           metadata={"smoke": "python"})
        assert b["status"] == "queued" and b["total"] == 2, b
        done = c.wait_for_batch(b["id"], poll=0.5, timeout=60)
        items = list(c.batch_results(b["id"], page_size=1))
        assert done["status"] == "completed" and [i["index"] for i in items] == [0, 1], (done, items)
        assert all(i["status"] == "done" and i["response"]["actions"] for i in items), items
        listed = [x["id"] for x in c.list_batches()]
        assert b["id"] in listed
        return f"{b['id']} {done['status']} done={done['done']} failed={done['failed']} metadata={done['metadata']}"

    def status():
        s = c.status()
        return f"{s['status']} parts={s['parts']}"

    def chart_mode_expected_to_fail():
        try:
            c.solve(chart="6m-nl500-o2_5-d100", preflop=[])
            return "answered (chart data present)"
        except AnonGTOError as e:
            return f"failed as expected locally: {e.status} {e.code}"

    for name, fn in [("solve custom", solve), ("invalid range -> InvalidRequestError", bad_range), ("account", account),
                     ("2-item batch: create, wait, results", batch), ("status", status),
                     ("chart mode (no chart data locally)", chart_mode_expected_to_fail)]:
        check(name, fn)

ok = sum(1 for r in results if r[1])
print(f"\n{ok}/{len(results)} passed")
sys.exit(0 if ok == len(results) else 1)
