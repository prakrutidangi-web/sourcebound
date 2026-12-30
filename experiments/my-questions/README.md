# Your own questions

You write 30 questions that your documents answer, and 10 that they do not.

1. Read the 12 PDFs in `documents/`. They describe one fictional company and were written
   by AI, as explained in [SOURCES.md](documents/SOURCES.md). The questions are yours.
2. Fill in `questions.toml`, following the examples at the top of that file.
3. Check it:

   ```sh
   npm run eval:check-questions
   ```

## Writing good questions

- Write a question as you would really ask it, then find the sentence that answers it.
  Copying the document's wording gives keyword search an unfair advantage.
- Mix them: some that use the document's words, some that use different words, some about
  names or numbers, and some that need two passages.
- Quote from within one page. Some PDFs have footers, and a quote that crosses a page
  would have the footer in the middle of it.
- Spread the questions across all your documents.
- For the 10 without answers, ask things that sound as if the documents could cover
  them. "What is the capital of France?" is too easy to reject.
- Finish before seeing any search results, and do not change the questions afterwards.

These questions are never used for tuning. Forty is too few for strong conclusions, so
they check whether the QASPER results hold on different documents.
