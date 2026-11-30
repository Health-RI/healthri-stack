"""Builds SHACL shapes from the rows of a metadata spreadsheet."""


def shapes_from_rows(rows):
    """One node shape for each distinct class in the sheet."""
    return sorted({row["class"] for row in rows})
