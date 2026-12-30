# Search experiments

Everything here is separate from the app. Experiments use their own database,
`sourcebound_eval`, and never read or write the app's data.

| Path | Contents |
|---|---|
| `my-questions/` | Prakruti's questions about 12 fictional, AI-written documents |
| `check_questions.py` | Checks that those questions are complete and their quotes exist |
| `qasper.py`, `own_questions.py` | Read the two question sets into the shape in `corpus.py` |
| `index.py` | Runs the app's own search queries over them |
| `metrics.py`, `scoring.py` | Recall@5, MRR, evidence coverage and intervals |
| `tune.py` | `npm run eval:tune`: chooses settings on development data (about 12 minutes) |
| `final.py` | `npm run eval:final`: scores the frozen settings, once |
| `results/` | The reports |
| `data/` | Downloaded datasets. Git-ignored |

The method is fixed in advance in
[decision 0013](../docs/decisions/0013-search-experiment-plan.md).

## Data credit

The public benchmark is **QASPER** v0.3 by the Allen Institute for AI, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is not included in this
repository.

> Pradeep Dasigi, Kyle Lo, Iz Beltagy, Arman Cohan, Noah A. Smith, and Matt Gardner.
> 2021. [A Dataset of Information-Seeking Questions and Answers Anchored in Research
> Papers](https://aclanthology.org/2021.naacl-main.365). In *Proceedings of NAACL 2021*.
