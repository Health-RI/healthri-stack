"""MkDocs hook: give every collapsible `??? type "Title"` block a slug id.

`pymdownx.details` renders `<details><summary>Title</summary>` without an id, so
links such as `remaining-work.md#9a-multi-value-literal-controls` land at the top
of the page. This hook adds `id=<slug>` to each `<details>`, using the same
`toc` slugify as headings, so existing links resolve.

It runs as a Markdown treeprocessor (not `on_page_content`) so the ids exist
before MkDocs collects anchors for `validation: anchors`.
`docs/assets/details-anchors.js` opens the targeted block in the browser.
"""

import html
from typing import Any
from xml.etree.ElementTree import Element

from markdown import Markdown
from markdown.extensions import Extension
from markdown.extensions.toc import render_inner_html, slugify, strip_tags, unique
from markdown.treeprocessors import Treeprocessor
from mkdocs.config.defaults import MkDocsConfig


class DetailsAnchorTreeprocessor(Treeprocessor):
    """Set `id` on `<details>` from its `<summary>` text, skipping taken ids."""

    def run(self, root: Element) -> None:
        used: set[str] = {el.get("id") for el in root.iter() if el.get("id")}
        for details in root.iter("details"):
            summary: Element | None = details.find("summary")
            if details.get("id") or summary is None:
                continue
            text: str = html.unescape(strip_tags(render_inner_html(summary, self.md)))
            slug: str = slugify(text, "-")
            if slug:
                details.set("id", unique(slug, used))


class DetailsAnchorExtension(Extension):
    """Register the treeprocessor before MkDocs' anchor extraction (priority 5)."""

    def extendMarkdown(self, md: Markdown) -> None:
        md.treeprocessors.register(DetailsAnchorTreeprocessor(md), "details_anchors", 6)


def on_config(config: MkDocsConfig, **kwargs: Any) -> MkDocsConfig:
    config.markdown_extensions.append(DetailsAnchorExtension())
    return config
