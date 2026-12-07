# Analysis

## Define the question first

“Analyse the relationship between two layers” could mean intersection, containment, distance or aggregation. Specify input layers, the relation, distance units and statistical definitions. The assistant can list layers and fields, then inspect tool schemas before running them.

## Execution path

User request → tool discovery → parameter schema → browser GIS execution → result inspection and verification → explanation.

For points inside village boundaries, define how boundary points, multiple polygon matches and unmatched points are handled. Output counts need not equal input counts; that alone does not prove data loss.

## Assess results

Numbers must come from deterministic tools, not mental arithmetic by a language model. Execution records expose calls and errors. A successful retry should be assessed by the final verified outcome. Spatial overlap and statistical association do not imply causation.

GIS calculations mainly run in the current browser engine. PostgreSQL stores accounts, conversations and project metadata; this does not mean every analysis runs in PostGIS. The application no longer relies on the former image-editing Redis/Worker pipeline.
