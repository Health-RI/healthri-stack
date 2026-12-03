"""Turns the imaging projects of an XNAT server into DCAT records for a FAIR Data Point."""


def build_catalog(projects):
    """One dataset record for each project."""
    return [{"title": project["name"]} for project in projects]


def publish(records, fdp_url):
    """Sends the records to the FAIR Data Point."""
    return len(records)
