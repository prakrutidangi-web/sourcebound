# 0013: Search experiment plan

Status: **approved by Prakruti**, 2026-12-30

No search experiment has been run. Only the structure of QASPER's development data has
been inspected. The test data has not been downloaded. Any later change to this plan is listed at the bottom with its date and reason.

## Question

How do retrieval method and chunk size affect whether the right evidence is found?

Two expectations, written down before seeing results:

1. Hybrid search finds more evidence than keyword or vector search alone.
2. Large chunks look better on recall@5, because five large chunks contain more text.
   That advantage shrinks or reverses when every size gets the same number of tokens.

## Data

**QASPER v0.3.** Questions about research papers, with evidence paragraphs marked by
annotators. Each question is searched within its own paper, because questions such as
"Which datasets do they use?" make no sense across papers.

- **Development** (281 papers, 1,005 questions): used for every tuning choice.
- **Test:** downloaded and scored once, after the settings are frozen in a commit.
- **Training:** not used.

**My own questions** (30 with answers, 10 without): scored once with the frozen
settings, searching across all of my documents together. Reported separately and never
used for tuning. I write the questions, but the 12 documents are fictional and were
written by AI (Claude), as stated in
[SOURCES.md](../../experiments/my-questions/documents/SOURCES.md).

### What is searched

Section headings and paragraphs, joined in order. The title and abstract are left out.
Question writers had read them, and no evidence in the development data points to the
abstract, so finding it could only count as a mistake.

### Which questions are scored

| Development questions | Count | Treatment |
|---|---|---|
| At least one annotator marked a paragraph | 888 | Scored |
| Every annotator said "unanswerable" | 60 | Evaluated separately |
| Evidence is only figures or tables, or missing | 53 | Excluded: there is no text to find |
| Evidence is only a section heading | 4 | Excluded: a heading supports nothing alone |

The same table will be reported for the test data. For scored questions, figure, table
and heading evidence is ignored and paragraphs are kept. In 65 scored questions, one
annotator marked evidence and another said "unanswerable". They stay in, and results
without them are also reported.

## What is compared

**Chunk sizes:** 128, 256 and 512 tokens, counted with the embedding model's own
tokenizer and **including** its two special tokens. So at most 126, 254 and 510 tokens
are text. 512 is the most the model can read.

**Chunking:** whole sentences are added until the next would not fit. A sentence that is
too long by itself is split between words. The finished chunk is counted again, and
exceeding the limit is an error, never a silent cut.

**Overlap:** none, or 20% of the chunk size in whole sentences. Chosen on development
data, then the same for every size.

**Methods:**

- **Keyword:** PostgreSQL full-text search. This is not BM25: it does not give rare
  words more weight. The question's words are joined with OR, so a passage does not need
  all of them.
- **Vector:** exact cosine similarity with bge-small-en-v1.5, using the question prefix
  its authors recommend and no approximate index.
- **Hybrid:** reciprocal rank fusion of the top 50 from each.
- **Random:** the same chunks in random order, averaged over 200 shuffles with a fixed
  seed. Papers are short: a typical one is about 4,700 tokens, so five 512-token chunks
  can be half of it. Without this baseline, a high recall could mean very little.

The experiment runs the same SQL as the app, in a separate database.

## Settings tuned on development data

| Setting | Values tried | Default |
|---|---|---|
| Overlap | 0%, 20% | 0% |
| Keyword ranking function | `ts_rank`, `ts_rank_cd` | `ts_rank` |
| Keyword length normalisation | 0 (none), 1 (log of length) | 0 |
| Fusion constant k | 10, 30, 60 | 60, from [Cormack et al. (2009)](https://doi.org/10.1145/1571941.1572114) |
| Vector weight in fusion | 0.3, 0.5, 0.7 | 0.5 (equal) |

Each choice maximises evidence coverage at 1,024 tokens, averaged over the three sizes.
Order: keyword settings and overlap first, using keyword and vector search, then fusion.
A value replaces its default only if it is better by more than 0.005, so noise does not
pick the settings.

## Scoring

A retrieved chunk **matches** an evidence paragraph when their overlap is at least half
of the shorter of the two. This suits both a small chunk inside a long paragraph and a
short paragraph inside a large chunk, and gives no credit for touching an edge. Results
for "any overlap at all" are also reported.

| Metric | Meaning |
|---|---|
| **Evidence coverage at 1,024 tokens** (main) | Share of the evidence text contained in the first 1,024 retrieved tokens. The last chunk is cut to fit exactly, and repeated text counts once as evidence but uses budget each time |
| Evidence coverage at 2,048 tokens | The same with a larger budget |
| Recall@5 | Share of evidence paragraphs matched by the first five chunks |
| MRR | 1 / position of the first matching chunk, or 0 if none is in the first 50 |

Recall@5 compares methods fairly at one size, but favours large chunks across sizes.
Coverage gives every size the same amount of text.

**Ties.** Equal scores are ordered by position in the document, as in the app, so results
repeat exactly. That could favour early passages, so every tie is also scored in reverse
order and the difference reported.

**Several annotators.** Each metric is calculated against each annotator who marked a
paragraph, and the best is kept, as QASPER's
[official scorer](https://github.com/allenai/qasper-led-baseline/blob/main/scripts/evaluator.py)
does for evidence. Different annotators can pick different passages that each answer the
question. Averages over annotators are also reported, since taking the best favours
questions with more annotators.

## Uncertainty

Questions about one paper are not independent. So 95% confidence intervals come from
resampling whole **papers**, 10,000 times. Methods are compared on the same resamples,
giving an interval for each difference.

The main comparisons are hybrid against vector and hybrid against keyword, at each size,
on the main metric. That is six, so about one false alarm in four such studies could be
expected by chance if no real differences existed. All other comparisons are exploratory.

## Questions without an answer

Search always returns something, so recall cannot score these. The test is whether the
best score separates answerable from unanswerable questions:

- **AUROC** for the top cosine similarity and the top keyword score. 0.5 means no better
  than guessing.
- One cut-off per method, chosen on development data to maximise the average of the two
  correct rates. On test data, report how many unanswerable questions pass it and how
  many answerable ones are wrongly rejected.

Fusion scores only reflect positions, not how good a match is, so hybrid search has no
such score. In the app, the final decision is made when answering (stage 5).

## My own 40 questions

This is **a small sanity check, not proof**. It shows whether the QASPER results look
plausible on different documents searched together. It cannot rank the methods reliably.

- **Every question is shown**, with its position of the first matching chunk, recall@5
  and coverage for each method, so a reader can see what lies behind the averages. Each
  quoted passage counts as one piece of evidence.
- **The 30 with answers:** averages with 95% confidence intervals from resampling the
  **questions** 10,000 times and taking the middle 95% of the averages. This treats
  questions as independent, which is not quite true when several use one document, so
  the real uncertainty is probably larger.
- **The 10 without answers:** the unchanged cut-off from QASPER is applied. The report
  gives counts, such as "7 of 10 rejected", with a 95% Wilson interval, which suits
  small counts. For 7 of 10 it runs from about 40% to 89%. It also gives how many of
  the 30 answerable questions are wrongly rejected, in the same way.

## Rules

- Test data is scored once. The script records the commit it ran from and refuses to run
  if results already exist or there are uncommitted changes. A crash before any score is
  shown may be fixed and re-run, and is reported.
- The app's default is the size and method with the best development result on the main
  metric. The test result is reported whether or not it agrees.
- Weak or negative results are reported like any others.

## Known limits

- Annotators may have missed passages that also answer a question. These count as wrong.
- QASPER covers one field, and its papers come as clean text, without PDF problems.
- Searching within one paper is easier than searching a whole workspace. Only my own 40
  questions test that.
- The unanswerable cut-off is tuned on searching a single paper. It may not transfer to
  searching several documents, where more passages compete and the best score tends to be
  higher. How it performs on my questions is reported, but it is not re-tuned on them.
- My 12 test documents are AI-written, in styles that imitate real workplace documents.
  They may still be cleaner, more consistent and easier to
  search than real documents. The same AI also helps build the search, so they are not a
  fully independent test.
- One embedding model is tested, so results may not hold for others.

## Changes after approval

**2026-12-30, before any search result was seen.** Details the plan left open:

- Coverage counts characters of evidence. The token budget counts text tokens only,
  because the two special tokens carry no text. The last chunk is cut after the last
  whole word that fits.
- The four keyword settings are compared as pairs, on keyword search alone with no
  overlap. Overlap is then chosen on the average of keyword and vector search. The nine
  fusion settings are also compared as pairs.
- If one paragraph appears twice in a paper, the first place counts.
- When no word of a question matches, its top keyword score is 0.
- With several annotators, each metric takes its own best annotator.
