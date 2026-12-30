# Search experiments

Everything here is separate from the app. Experiments will use their own database,
`sourcebound_eval`, and never read or write the app's data.

| Path | Contents |
|---|---|
| `my-questions/` | Prakruti's questions about 12 fictional, AI-written documents |
| `check_questions.py` | Checks that those questions are complete and their quotes exist |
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
