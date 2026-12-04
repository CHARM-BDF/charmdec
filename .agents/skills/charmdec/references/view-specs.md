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
