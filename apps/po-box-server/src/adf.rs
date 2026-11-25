//! A draft as an Atlassian Document Format document.
//!
//! That is what Jira Cloud's REST API v3 takes as an issue description. Each non-empty field
//! becomes a heading (its label) followed by its value: paragraphs for text, a bullet list or
//! numbered list for items.

use serde_json::{Value, json};

use crate::{
    draft::{Draft, DraftField},
    templates::{FieldKind, FieldSpec, template_for},
};

const HEADING_LEVEL: u8 = 3;

fn text_node(text: &str) -> Value {
    json!({"type": "text", "text": text})
}

fn paragraph(text: &str) -> Value {
    json!({"type": "paragraph", "content": [text_node(text)]})
}

fn list(kind: &str, items: &[String]) -> Value {
    let entries: Vec<Value> = items
        .iter()
        .map(|item| json!({"type": "listItem", "content": [paragraph(item)]}))
        .collect();
    json!({"type": kind, "content": entries})
}

fn value_nodes(spec: &FieldSpec, field: &DraftField) -> Vec<Value> {
    match spec.kind {
        // Jira rejects an empty text node, so blank lines are dropped rather than sent.
        FieldKind::Text | FieldKind::Line => field
            .text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(paragraph)
            .collect(),
        FieldKind::List => vec![list("bulletList", &field.items)],
        FieldKind::Steps => vec![list("orderedList", &field.items)],
    }
}

/// The description of a [normalised](Draft::normalized) draft.
#[must_use]
pub fn description(draft: &Draft) -> Value {
    let template = template_for(draft.ticket_type);
    let mut content = Vec::new();
    for spec in template.fields {
        let Some(field) = draft.fields.iter().find(|field| field.key == spec.key) else {
            continue;
        };
        if field.is_empty() {
            continue;
        }
        content.push(json!({
            "type": "heading",
            "attrs": {"level": HEADING_LEVEL},
            "content": [text_node(spec.label)],
        }));
        content.extend(value_nodes(spec, field));
    }
    json!({"type": "doc", "version": 1, "content": content})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::templates::TicketType;

    fn draft() -> Draft {
        Draft {
            id: "d".to_owned(),
            ticket_type: TicketType::Bug,
            title: "t".to_owned(),
            fields: vec![
                DraftField {
                    key: "context".to_owned(),
                    text: "First line\n\nSecond line".to_owned(),
                    items: vec![],
                },
                DraftField {
                    key: "reproduction_steps".to_owned(),
                    text: String::new(),
                    items: vec!["Open it".to_owned(), "Look".to_owned()],
                },
                DraftField {
                    key: "possible_solution".to_owned(),
                    text: String::new(),
                    items: vec![],
                },
            ],
        }
        .normalized()
    }

    #[test]
    fn is_a_version_one_document() {
        let doc = description(&draft());
        assert_eq!(doc["type"], "doc");
        assert_eq!(doc["version"], 1);
    }

    #[test]
    fn prints_each_filled_field_as_a_heading_and_its_value() {
        let doc = description(&draft());
        let content = doc["content"].as_array().map_or(&[][..], Vec::as_slice);
        assert_eq!(content[0]["type"], "heading");
        assert_eq!(content[0]["content"][0]["text"], "Context");
        // Blank lines inside a text field are not sent as empty paragraphs.
        assert_eq!(content[1]["content"][0]["text"], "First line");
        assert_eq!(content[2]["content"][0]["text"], "Second line");
        assert_eq!(content[3]["content"][0]["text"], "Reproduction steps");
        assert_eq!(content[4]["type"], "orderedList");
        assert_eq!(content[4]["content"].as_array().map(Vec::len), Some(2));
    }

    #[test]
    fn leaves_out_an_empty_field_entirely() {
        let text = description(&draft()).to_string();
        assert!(!text.contains("Possible solution"));
    }
}
