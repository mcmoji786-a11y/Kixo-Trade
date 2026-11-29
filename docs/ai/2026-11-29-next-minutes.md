# Kixo AI next minutes, 1 to 10 minutes ahead: test results (2026-11-29)

Model: `ai/scalp.py`, trained by `ai/train_scalp.py` on Kixo's own trades (22 days, 756,222
moments of 61,178 coins, one every 15 s while a coin trades on its launch curve). Each moment
reads the coin's last 2 minutes of trades. Trained on the older 75% of moments, tested on the
newest 25% (189,056 moments) it never saw.

| Question at each moment | Happens (base) | AUC | Top tenth: model said | Top tenth: really happened |
| --- | --- | --- | --- | --- |
| Up 10% within 1 minute | 36.6% | 0.861 | 80.5% | 78.9% |
| Up 20% within 2 minutes | 33.3% | 0.846 | 75.0% | 73.4% |
| Up 50% within 5 minutes | 24.6% | 0.819 | 59.3% | 57.1% |
| Down 15% within 2 minutes | 48.4% | 0.908 | 95.7% | 95.2% |
| **Up 30% within 10 minutes** (new) | 32.8% | 0.821 | 69.9% | 67.9% |
| **Falls to half within 10 minutes** (new) | 36.4% | 0.913 | 89.3% | 88.3% |

AUC: 0.5 is a coin toss, 1.0 is always right. "Top tenth": the tenth of moments the model was
most sure about, what it said against what happened; they match, so its chances can be shown
as they are.

The tested quick trade (buy, sell at +20% or -10%, out after 2 minutes, 1% cost each side),
taken only when the model's scalp chance is in its top 1%: +6.8% a trade on the first half of
the test days (472 trades, 60% won) and +7.5% on the second (368 trades, 63% won). Every
moment taken blindly lost 1.2 to 1.6% a trade.

Limits: only coins on their launch curve (the market it learned on); quiet coins (fewer than 3
trades in 2 minutes) get no read. 10 seconds ahead is not forecast: the analysis and the AI
alerts show what the last 10 seconds of trades did (a fast move, the creator or a whale
selling) the moment it happens.
