---
name: seo-aeo
description: Shapes Vizvest guides so answer engines and AI Overviews can quote them: an answer-first opening, question-style H2s that answer in their first sentence, self-contained passages, plain definitions, comparison tables and 4 to 6 frontmatter FAQs matched to real Search Console queries. Use when writing or revising an article, when a page gets impressions but few clicks, or when asked about AEO, featured snippets or "answer-first".
user-invocable: true
---
<!-- Adapted from AgriciDaniel/claude-seo (MIT) @ b209a09. Built from skills/seo-geo and skills/seo-content. Tailored for Vizvest. -->

# Answer-engine optimisation (AEO)

**This is a project heuristic, not a Google requirement.** Google's AI optimisation guide says no special chunking or AI-specific rewriting is needed. Vizvest uses this structure because it makes guides easier for people to scan and easier for any system to quote accurately, and the playbook makes parts of it binding ("Answer the title's question in the first paragraph, use question-style H2s, and add 4 to 6 FAQs in the frontmatter"). Never promise that it earns citations or clicks.

## Inputs

- `content/articles/<slug>.mdx`, `docs/seo-playbook.md`, and `seo-content` rules (they still apply: no tax content, only real features, sourced Trading 212 facts, British English, no dashes).
- Optional: a Search Console Performance export (queries, pages, clicks, impressions, CTR, position) the owner provides. Do not guess query data.

## Checklist per guide

### Opening paragraph
- [ ] Answers the title question in the first 40 to 60 words, before any background.
- [ ] Stands alone: makes sense quoted without the title or the rest of the page.
- [ ] Contains the concrete facts (numbers, menu path, column name) with units, and nothing that needs "as above".
- Example from the fees guide: "Trading 212 charges no commission and no custody fee on Invest and ISA accounts, so its fees are low but not zero. The main charge is a 0.15% FX fee ..."

### Headings and sections
- [ ] H2s are the questions people ask ("How much is the Trading 212 FX fee?"), not labels ("FX fee").
- [ ] The first sentence under each H2 answers it directly; detail, caveats and examples follow.
- [ ] Each section is self-contained: names its subject instead of "it" or "this", and repeats the key number if needed.
- [ ] Definitions use "X is ..." ("A CSV export is ...").
- [ ] Comparisons and option lists are GFM tables (cost, amount, when it applies, where it shows in the CSV).
- [ ] Steps are numbered lists with the exact Trading 212 labels in bold.
- [ ] Facts link their help-centre source inline; worked examples are labelled as examples.

### FAQs (frontmatter `faqs`)
- [ ] 4 to 6 entries; a different count is a Medium finding. Count them on every run.
- [ ] Each question matches a real query; prefer queries from the owner's Search Console export. Firecrawl search returns no People Also Ask data, so without an export mark the query source "unconfirmed".
- [ ] Answers are 1 to 3 sentences, complete on their own, and consistent with the body (same numbers).
- [ ] No FAQ repeats an H2 word for word unless it adds the short answer.
- Frontmatter FAQs feed `FAQPage` JSON-LD and llms-full.txt, and the page renders them when the body has no "Frequently asked questions" section of its own (`needsRenderedFaqs()`). FAQ rich results are retired (May 2026), so the reason for them is the reader and quotability, not a SERP feature.

## Mapping a zero-click query cluster to a page edit

Use when Search Console shows a page with impressions but low CTR, or queries where Google answers on the results page.

1. From the owner's export, filter to one page; group its queries by the question they ask (e.g. "trading 212 fx fee", "trading 212 currency conversion fee", "how much is trading 212 fx fee" are one cluster).
2. For each cluster, find where the page answers it: opening paragraph, an H2, a FAQ, or nowhere.
3. Decide the edit:

| Finding | Edit |
|---|---|
| Not answered | Add a question H2 or FAQ that answers it in its first sentence |
| Answered deep in a section | Move the answer to the section's first sentence |
| Answered, but the title or description does not show it | Rewrite title (60 chars) or description (155 chars) to lead with that phrase |
| Answered fully on the results page already | Keep the direct answer, and add what the snippet cannot: the CSV column, a worked example, a link to check it in Vizvest |
| Belongs to another guide | Link to that guide; do not duplicate it (cannibalisation) |

4. Make the MDX edit, move `lastModified` only if content changed, and record the cluster, date and expected effect in the audit or playbook.
5. Recheck the same queries in Search Console after about four weeks (owner action). CTR moves with position and SERP layout, so compare like for like.

## Output

Per guide: the current first 60 words, a proposed rewrite if needed, a heading table (current, proposed, first sentence), the FAQ set with its query source, and any zero-click edits. Edits go in the MDX file; Search Console steps are owner actions.
