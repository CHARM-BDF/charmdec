# CharmDec Canvas View Specs (`charmdec_publish_view`)

All `evidenceIds` and `claimIds` accept either labels (`"E1"`, `"C2"`) or
0-based numeric IDs (`0`, `1`). Always set a stable `slug` (e.g., `"summary"`,
`"evidence-matrix"`, `"candidates"`) so subsequent updates replace the view in
place instead of creating duplicates.

## 1. `table`
```json
{
  "columns": [
    { "key": "drug", "label": "Drug" },
    { "key": "ic50_nm", "label": "IC50 (nM)", "numeric": true },
    { "key": "phase", "label": "Max Phase", "numeric": true }
  ],
  "rows": [
    {
      "id": "imatinib",
      "cells": { "drug": "Imatinib", "ic50_nm": 25, "phase": 4 },
      "evidenceIds": ["E1"],
      "claimIds": ["C1"],
      "note": "Primary BCR-ABL1 inhibitor"
    }
  ]
}
```

## 2. `matrix`
Cell `polarity` must be one of `"supports"`, `"refutes"`, `"mixed"`, `"gap"`.
```json
{
  "columns": ["Target Binding", "Clinical Evidence", "Safety"],
  "rows": [
    {
      "label": "Candidate A",
      "subtitle": "Small-molecule inhibitor",
      "cells": {
        "Target Binding": {
          "polarity": "supports",
          "summary": "IC50 = 25 nM in ChEMBL",
          "evidenceIds": ["E1"],
          "claimIds": ["C1"]
        },
        "Clinical Evidence": {
          "polarity": "mixed",
          "summary": "2 Phase II trials, 1 terminated",
          "evidenceIds": ["E2"],
          "claimIds": ["C2"]
        },
        "Safety": {
          "polarity": "gap",
          "summary": "CTD query returned HTTP error",
          "evidenceIds": ["E3"]
        }
      }
    }
  ]
}
```

## 3. `brief`
Any `error` or `empty` evidence in the workspace is also auto-surfaced under
Coverage Gaps in the UI; declare `gaps` explicitly for nuanced omissions.
```json
{
  "sections": [
    {
      "heading": "Bottom Line",
      "body": "Concise synthesis referencing verified findings.",
      "claimIds": ["C1", "C2"],
      "evidenceIds": ["E1"]
    }
  ],
  "gaps": [
    {
      "title": "CTD chemical-gene lookup failed",
      "detail": "CTD API returned non-JSON response; verify toxicity via ChEMBL/PubMed instead.",
      "evidenceId": "E3"
    }
  ]
}
```

## 4. `chart`
Either a horizontal bar chart (`chartType: "bar"`) or a grounded image
(`chartType: "image"` with `imageDataUrl`):
```json
{
  "chartType": "bar",
  "xLabel": "Candidate",
  "yLabel": "Binding Affinity (pChEMBL)",
  "data": [
    {
      "label": "Candidate A",
      "value": 7.6,
      "group": "Kinase",
      "evidenceId": "E1",
      "claimId": "C1"
    }
  ]
}
```

## 5. `paper`
Tufte-style annotated Paper Reader view: readable paper sections on the left with
inline claim highlights (auto-matched from linked `claimIds` or explicit `highlights`),
and live margin notes + automatic dispute/attack cards (`rebuts`/`undercuts` from the
ledger) aligned beside each section on the right.
```json
{
  "citation": {
    "authors": "Rossouw JE, Anderson GL, Prentice RL, et al.",
    "journal": "JAMA",
    "year": 2002,
    "pmid": "12117397",
    "doi": "10.1001/jama.288.3.321"
  },
  "takeaway": "WHI stopped early for excess breast cancer and CHD overall, but enrolled mostly older women (mean age 63.4y), motivating the Timing Hypothesis.",
  "glossary": [
    { "term": "CEE+MPA", "definition": "Conjugated equine estrogens 0.625 mg/d plus medroxyprogesterone acetate 2.5 mg/d." }
  ],
  "evidenceIds": ["E7"],
  "claimIds": ["C2", "C4"],
  "sections": [
    {
      "heading": "Primary Cardiovascular Outcomes",
      "role": "results",
      "body": "In 16,608 postmenopausal women aged 50-79 years, CEE+MPA increased coronary heart disease (HR 1.29), stroke (HR 1.41), and pulmonary embolism (HR 2.13).",
      "highlights": [
        { "quote": "CEE+MPA increased coronary heart disease (HR 1.29)", "claimId": "C2", "role": "measured" }
      ],
      "table": {
        "caption": "WHI Estrogen + Progestin Primary Outcomes",
        "columns": ["Endpoint", "Hazard Ratio", "95% CI"],
        "rows": [["CHD", "1.29", "1.02–1.63"], ["Stroke", "1.41", "1.07–1.85"]]
      },
      "marginNotes": [
        {
          "label": "Cohort age skew",
          "kind": "caveat",
          "body": "Mean age at enrollment was 63.4 years (>10 years post-menopause for most women).",
          "claimIds": ["C4"]
        }
      ],
      "claimIds": ["C2", "C4"],
      "evidenceIds": ["E7"]
    }
  ]
}
```
