# Data and attachments

## Choose an entry point

Add Data in Full GIS is appropriate when a file should become a layer directly. Chat attachments let the assistant read instructions and inspect data before import or analysis.

Common GIS exchange formats include GeoJSON, Shapefile ZIP, GeoPackage and GeoTIFF; the actual importer determines support. A Shapefile needs its companion files in the same ZIP, not only the `.shp`. Large rasters and complex datasets are limited by browser memory.

## Upload, parse and import are different steps

1. Upload stores the original file.
2. Parsing extracts its type, fields or content summary, or reports a failure.
3. Import creates map layers. Check feature counts, CRS, extent and fields afterwards.

A “ready” attachment is not a spatial QA certificate. CSV coordinate columns, delimiter and CRS also need confirmation.

## Keep data traceable

Original attachments live in object storage; metadata links them to a project and assistant conversation. Analysis should produce derived layers instead of overwriting originals. Missing CRS, invalid geometry and data loss must be reported rather than silently guessed.
