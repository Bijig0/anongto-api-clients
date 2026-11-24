"""Analyse one spot: the big blind against a button open on Jh9s4d, first to act and then facing a small c-bet.

    pip install anongto
    ANONGTO_API_KEY=agto_... python analyse_spot.py
"""

from anongto import Client, InvalidRequestError, RateLimitError

BTN_OPEN = "22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 85s+, 75s+, 64s+, 54s, A2o+, K8o+, Q9o+, J9o+, T8o+, 98o"
BB_CALL = (
    "22-99, TT-JJ:0.5, A2s-A9s, ATs-AJs:0.6, K2s+, Q2s+, J4s+, T6s+, 96s+, 85s+, 74s+, 63s+, 53s+, 43s, "
    "A2o-AJo, K7o-KQo, Q8o+, J8o+, T8o+, 98o, 87o"
)
SPOT = {
    "board": "Jh9s4d",
    "pot_bb": 5.5,  # a 2.5 bb open, the BB calls, the SB folded its 0.5
    "stack_bb": 97.5,
    "ranges": {"oop": BB_CALL, "ip": BTN_OPEN},
    "bet_sizes": ["33%", "75%"],
}
HANDS = ["AJs", "KJs", "T9s", "QTs", "87s", "A5s", "44"]


def show(title: str, answer: dict) -> None:
    print(
        f"\n{title}: {answer['street']} {answer['board']}, {answer['to_act']} to act, pot {answer['pot_bb']} bb, "
        f"to call {answer['to_call_bb']} bb, range EV {answer['ev_bb']} bb"
    )
    for a in answer["actions"]:
        ev = "n/a" if a["ev_bb"] is None else f"{a['ev_bb']:.2f}"
        print(f"  {a['action']:<12} {a['frequency']:6.1%}   EV {ev}")


with Client() as client:
    try:
        # 1. the BB first to act
        first = client.solve(SPOT, line=[], detail="summary")
        show("BB first to act", first)

        # 2. the BB checks, the BTN bets 33% (1.82 bb): what does the BB do, hand by hand?
        facing = client.solve(SPOT, line=["check", "bet 1.82"], detail="classes")
        show("BB facing a 1.82 bb bet", facing)
        print("\n  hand   weight   EV      strategy")
        for h in HANDS:
            info = facing.get("hands", {}).get(h)
            if not info or not info.get("weight"):
                print(f"  {h:<6} not in the BB's range here")
                continue
            best = sorted(info["strategy"].items(), key=lambda x: -x[1])
            strat = ", ".join(f"{a} {f:.0%}" for a, f in best if f >= 0.01)
            print(f"  {h:<6} {info['weight']:.2f}     {info['ev_bb']:>6}  {strat}")

        q = client.last_quota
        left = f"{q.remaining} of {q.limit}" if q else "?"
        print(f"\nsolved in {facing['timing']['server_ms']} ms on our side; {left} requests left today")
    except InvalidRequestError as e:
        print("the spot was refused:", e.code, e.message)
    except RateLimitError as e:
        print("out of quota for today" if e.quota_exceeded else f"slow down: retry in {e.retry_after}s")
