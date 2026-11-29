"""How often Kixo AI's live calls came true: every coin it scored live (data/ai_outcomes.jsonl),
what it said 2 minutes after launch, and what the coin did in the next hour."""
import json, datetime

rows = [json.loads(l) for l in open(r"E:\Moxnexa Trade\data\ai_outcomes.jsonl", encoding="utf8") if l.strip()]
rows = [r for r in rows if r.get("high_x", 0) > 0]
t0 = datetime.datetime.utcfromtimestamp(min(r["at"] for r in rows))
t1 = datetime.datetime.utcfromtimestamp(max(r["at"] for r in rows))
print(f"coins scored live: {len(rows):,}  ({t0:%Y-%m-%d} to {t1:%Y-%m-%d})")
base2x = sum(r["doubled"] for r in rows) / len(rows)
print(f"of all coins, doubled within the hour: {base2x*100:.1f}%\n")

def table(title, key, edges, hit):
    print(title)
    print(f"  {'AI said':<12}{'coins':>8}{'AI avg':>9}{'came true':>11}")
    for lo, hi in zip(edges, edges[1:]):
        b = [r for r in rows if lo <= r[key] < hi]
        if not b:
            continue
        said = sum(r[key] for r in b) / len(b)
        true = sum(hit(r) for r in b) / len(b)
        print(f"  {f'{lo*100:.0f}-{hi*100:.0f}%':<12}{len(b):>8,}{said*100:>8.1f}%{true*100:>10.1f}%")
    print()

table("2x chance (doubles within 1 hour):", "pump", [0, .05, .10, .20, .30, .40, .50, 1.01], lambda r: r["doubled"])
table("Dump chance (falls to 30% within 1 hour):", "dump", [0, .05, .10, .20, .40, .60, .80, 1.01], lambda r: r["dumped"])

print("When the AI gave a coin a high 2x chance, how high did it go in the hour:")
print(f"  {'2x chance':<12}{'coins':>8}{'+20%':>8}{'+50%':>8}{'2x':>8}{'5x':>8}{'fell 50%':>10}")
for lo in (0.0, 0.10, 0.20, 0.30, 0.40, 0.50):
    b = [r for r in rows if r["pump"] >= lo]
    f = lambda c: sum(c(r) for r in b) / len(b) * 100
    print(f"  {('every coin' if lo == 0 else f'>= {lo*100:.0f}%'):<12}{len(b):>8,}{f(lambda r: r['high_x'] >= 1.2):>7.0f}%{f(lambda r: r['high_x'] >= 1.5):>7.0f}%{f(lambda r: r['high_x'] >= 2):>7.0f}%{f(lambda r: r['high_x'] >= 5):>7.0f}%{f(lambda r: r['low_x'] <= 0.5):>9.0f}%")
print()
safe = [r for r in rows if r["dump"] < 0.10 and r["pump"] >= 0.20]
if safe:
    f = lambda c: sum(c(r) for r in safe) / len(safe) * 100
    print(f"Low danger (< 10%) and 2x chance >= 20%: {len(safe):,} coins; +50% {f(lambda r: r['high_x']>=1.5):.0f}%, 2x {f(lambda r: r['doubled']):.0f}%, fell 50% {f(lambda r: r['low_x']<=0.5):.0f}%")
