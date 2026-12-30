# Results on QASPER's development data

Made by `npm run eval:tune`, following [decision 0013](../../docs/decisions/0013-search-experiment-plan.md). These settings were chosen on these same questions, so the results are slightly flattering. The test data gives the fair measurement.

Brackets show 95% confidence intervals from resampling papers.

## Questions

| Questions | Count |
| --- | --- |
| scored | 888 |
| unanswerable | 60 |
| excluded: evidence is only figures or tables, or missing | 53 |
| excluded: evidence is only a heading | 4 |

## Tuning

Evidence coverage at 1,024 tokens, averaged over the three chunk sizes. A default is replaced only if something beats it by more than 0.005.

| Keyword setting | Coverage |  |
| --- | --- | --- |
| ts_rank, 0 | 0.5775 | chosen |
| ts_rank, 1 | 0.5784 |  |
| ts_rank_cd, 0 | 0.5692 |  |
| ts_rank_cd, 1 | 0.5649 |  |

| Overlap | Coverage |  |
| --- | --- | --- |
| 0% | 0.5742 | chosen |
| 20% | 0.5743 |  |

| Fusion setting | Coverage |  |
| --- | --- | --- |
| k=10, weight=0.3 | 0.6107 |  |
| k=10, weight=0.5 | 0.6178 |  |
| k=10, weight=0.7 | 0.6096 |  |
| k=30, weight=0.3 | 0.6065 |  |
| k=30, weight=0.5 | 0.6172 |  |
| k=30, weight=0.7 | 0.6058 |  |
| k=60, weight=0.3 | 0.6089 |  |
| k=60, weight=0.5 | 0.6169 | chosen |
| k=60, weight=0.7 | 0.6057 |  |

Best on the main metric: **hybrid search with 256-token chunks**.

## Results by method and chunk size

| Chunk size | Method | coverage@1024 | coverage@2048 | recall@5 | MRR |
| --- | --- | --- | --- | --- | --- |
| 128 | keyword | 0.574 (0.547 to 0.601) | 0.725 (0.699 to 0.750) | 0.528 (0.496 to 0.560) | 0.419 (0.392 to 0.445) |
| 128 | vector | 0.602 (0.577 to 0.629) | 0.809 (0.788 to 0.830) | 0.554 (0.524 to 0.584) | 0.458 (0.432 to 0.484) |
| 128 | hybrid | 0.622 (0.597 to 0.648) | 0.822 (0.800 to 0.843) | 0.589 (0.559 to 0.620) | 0.471 (0.445 to 0.496) |
| 128 | random | 0.282 (0.267 to 0.298) | 0.528 (0.503 to 0.554) | 0.215 (0.203 to 0.228) | 0.188 (0.179 to 0.197) |
| 256 | keyword | 0.605 (0.576 to 0.633) | 0.799 (0.775 to 0.823) | 0.676 (0.646 to 0.706) | 0.496 (0.470 to 0.522) |
| 256 | vector | 0.588 (0.560 to 0.616) | 0.805 (0.784 to 0.827) | 0.652 (0.623 to 0.681) | 0.501 (0.475 to 0.528) |
| 256 | hybrid | 0.637 (0.609 to 0.664) | 0.836 (0.813 to 0.858) | 0.697 (0.668 to 0.726) | 0.529 (0.500 to 0.558) |
| 256 | random | 0.285 (0.270 to 0.301) | 0.532 (0.508 to 0.558) | 0.329 (0.313 to 0.346) | 0.249 (0.239 to 0.258) |
| 512 | keyword | 0.554 (0.522 to 0.586) | 0.782 (0.754 to 0.809) | 0.844 (0.818 to 0.869) | 0.597 (0.572 to 0.622) |
| 512 | vector | 0.523 (0.493 to 0.553) | 0.766 (0.743 to 0.791) | 0.817 (0.793 to 0.840) | 0.553 (0.529 to 0.577) |
| 512 | hybrid | 0.591 (0.560 to 0.621) | 0.817 (0.793 to 0.839) | 0.864 (0.842 to 0.886) | 0.624 (0.600 to 0.648) |
| 512 | random | 0.283 (0.268 to 0.299) | 0.533 (0.507 to 0.559) | 0.591 (0.565 to 0.617) | 0.364 (0.352 to 0.377) |

## Main comparisons: evidence coverage at 1,024 tokens

| Chunk size | Hybrid minus keyword | Hybrid minus vector |
| --- | --- | --- |
| 128 | +0.048 (+0.032 to +0.065) | +0.020 (+0.000 to +0.039) |
| 256 | +0.032 (+0.011 to +0.055) | +0.049 (+0.029 to +0.071) |
| 512 | +0.037 (+0.012 to +0.063) | +0.068 (+0.043 to +0.094) |

## Checks on the scoring rules

Hybrid search only. Each column changes one rule.

| Chunk size | Metric | As planned | Average annotator | Without disputed questions | Ties reversed |
| --- | --- | --- | --- | --- | --- |
| 128 | coverage@1024 | 0.622 | 0.580 | 0.631 | 0.620 |
| 128 | coverage@2048 | 0.822 | 0.789 | 0.823 | 0.820 |
| 128 | recall@5 | 0.589 | 0.535 | 0.600 | 0.583 |
| 128 | MRR | 0.471 | 0.424 | 0.480 | 0.456 |
| 256 | coverage@1024 | 0.637 | 0.589 | 0.641 | 0.633 |
| 256 | coverage@2048 | 0.836 | 0.801 | 0.840 | 0.835 |
| 256 | recall@5 | 0.697 | 0.646 | 0.703 | 0.696 |
| 256 | MRR | 0.529 | 0.486 | 0.533 | 0.518 |
| 512 | coverage@1024 | 0.591 | 0.543 | 0.599 | 0.582 |
| 512 | coverage@2048 | 0.817 | 0.778 | 0.820 | 0.816 |
| 512 | recall@5 | 0.864 | 0.831 | 0.869 | 0.862 |
| 512 | MRR | 0.624 | 0.584 | 0.626 | 0.607 |

If any overlap at all counted as a match:

| Chunk size | Method | recall@5, any overlap | MRR, any overlap |
| --- | --- | --- | --- |
| 128 | keyword | 0.631 | 0.486 |
| 128 | vector | 0.650 | 0.523 |
| 128 | hybrid | 0.690 | 0.540 |
| 128 | random | 0.288 | 0.228 |
| 256 | keyword | 0.754 | 0.554 |
| 256 | vector | 0.727 | 0.556 |
| 256 | hybrid | 0.776 | 0.590 |
| 256 | random | 0.422 | 0.297 |
| 512 | keyword | 0.873 | 0.625 |
| 512 | vector | 0.843 | 0.591 |
| 512 | hybrid | 0.889 | 0.656 |
| 512 | random | 0.642 | 0.399 |

## Questions without an answer

| Chunk size | Score | AUROC | Cut-off | Unanswerable, wrongly accepted | Answerable, wrongly rejected |
| --- | --- | --- | --- | --- | --- |
| 128 | keyword | 0.686 | 0.0445 | 22 of 60 | 292 of 888 |
| 128 | vector | 0.577 | 0.6819 | 24 of 60 | 387 of 888 |
| 256 | keyword | 0.697 | 0.0423 | 28 of 60 | 170 of 888 |
| 256 | vector | 0.575 | 0.7393 | 5 of 60 | 673 of 888 |
| 512 | keyword | 0.687 | 0.0501 | 28 of 60 | 194 of 888 |
| 512 | vector | 0.565 | 0.6467 | 22 of 60 | 395 of 888 |
