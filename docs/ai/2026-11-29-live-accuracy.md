# Kixo AI, live accuracy (2026-11-29)

Every coin Kixo AI scored live, 2 minutes after launch, and what it did in the next hour (`data/ai_outcomes.jsonl`). Recompute with `E:\KixoAI\venv\Scripts\python.exe ai\live_accuracy.py`.

```
coins scored live: 14,219  (2026-11-27 to 2026-11-29)
of all coins, doubled within the hour: 3.6%

2x chance (doubles within 1 hour):
  AI said        coins   AI avg  came true
  0-5%          11,847     0.8%       0.6%
  5-10%            678     7.1%       7.5%
  10-20%           688    14.6%      16.6%
  20-30%           492    24.9%      25.0%
  30-40%           410    34.9%      29.5%
  40-50%           101    42.8%      34.7%
  50-101%            3    51.0%      33.3%

Dump chance (falls to 30% within 1 hour):
  AI said        coins   AI avg  came true
  0-5%          12,161     0.7%       0.5%
  5-10%            436     6.9%       6.9%
  10-20%           354    14.5%      16.9%
  20-40%           403    29.6%      30.0%
  40-60%           474    49.9%      52.5%
  60-80%           327    68.6%      64.5%
  80-101%           64    83.5%      82.8%

When the AI gave a coin a high 2x chance, how high did it go in the hour:
  2x chance      coins    +20%    +50%      2x      5x  fell 50%
  every coin    14,219      8%      6%      4%      1%        8%
  >= 10%         1,694     48%     36%     23%      6%       56%
  >= 20%         1,006     55%     41%     28%      7%       69%
  >= 30%           514     59%     45%     31%      8%       74%
  >= 40%           104     59%     49%     35%     11%       79%
  >= 50%             3     33%     33%     33%      0%      100%

Low danger (< 10%) and 2x chance >= 20%: 39 coins; +50% 31%, 2x 13%, fell 50% 67%
```
