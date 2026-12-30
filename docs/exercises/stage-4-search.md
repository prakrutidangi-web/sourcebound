# Stage 4 exercise: combine rankings and measure them

**Your task:** write three small functions. Thirteen Python tests fail until they are
right, and Search in the app says it is not available.

| Function | File |
|---|---|
| `reciprocal_rank_fusion` | `apps/ai/sourcebound_ai/fusion.py` |
| `recall_at_k` | `experiments/metrics.py` |
| `reciprocal_rank` | `experiments/metrics.py` |

```sh
npm run test:ai
```

To run one step's tests only, add its name:

```sh
npm run test:ai -- -k Step1
```

## Rank fusion

**The idea.** Keyword scores and vector scores use different scales, so adding them makes
no sense. Positions do compare: first is first in both. Each ranking gives an id
`weight / (k + position)`, and an id in both rankings adds the two.

By hand, with k = 60 and equal weights, for keyword `[1, 2]` and vector `[3, 2]`:

| id | keyword | vector | total |
|---|---|---|---|
| 1 | 0.5 / 61 | | 0.00820 |
| 2 | 0.5 / 62 | 0.5 / 62 | **0.01613** |
| 3 | | 0.5 / 61 | 0.00820 |

Id 2 wins without being first anywhere, because both searches found it.

**Step 1: scores.** Use a weight of 0.5 for both rankings for now.

- Keep a dictionary from id to score, and go through each ranking adding to it.
- `enumerate(ranking, start=1)` gives you the positions.
- `scores.get(some_id, 0.0)` gives 0 for an id you have not seen yet.
- Return the dictionary's items sorted by score, highest first.

**Step 2: weights.** Use `vector_weight` for the vector ranking and `1 - vector_weight`
for the keyword ranking.

**Step 3: ties.** Equal scores must put the smaller id first. A sort key can be a pair.
Python compares the first parts, and looks at the second only when they are equal. How
can one part sort from high to low while the other sorts from low to high?

When these pass, try Search in the app.

## Metrics

Read the example at the top of `experiments/metrics.py` first.

**Step 4: `recall_at_k`.** Which *different* paragraphs do the first k chunks match,
together? Divide how many there are by `evidence_count`.

- `matches[:k]` works even when there are fewer than k.
- Two chunks that match the same paragraph count once. Which Python type removes
  duplicates for you?

**Step 5: `reciprocal_rank`.** Go through the chunks in order. At the first one that
matches anything, return 1 / its position. What should happen if the loop ends?

## Be ready to explain

- Why does fusion use positions and not scores?
- What does a larger k change? Compare positions 1 and 10 with k = 1, then with k = 60.
- Search A finds a question's two paragraphs at positions 1 and 9. Search B finds them at
  4 and 5. Which has better recall@5, and which has the better reciprocal rank?
