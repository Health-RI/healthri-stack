use uuid::Uuid;

/// An `OData` `$filter`, built only through typed constructors.
///
/// A value can't change the meaning of the expression. Column names are `&'static str`: they are
/// constants in the calling service, never something a request supplies.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Filter(String);

impl Filter {
    #[must_use]
    pub fn eq_guid(column: &'static str, value: Uuid) -> Self {
        // Dataverse writes a GUID unquoted.
        Self(format!("{column} eq {value}"))
    }

    #[must_use]
    pub fn eq_string(column: &'static str, value: &str) -> Self {
        // A quote inside an OData string literal is escaped by doubling it.
        Self(format!("{column} eq '{}'", value.replace('\'', "''")))
    }

    #[must_use]
    pub fn eq_int(column: &'static str, value: i64) -> Self {
        Self(format!("{column} eq {value}"))
    }

    #[must_use]
    pub fn eq_bool(column: &'static str, value: bool) -> Self {
        Self(format!("{column} eq {value}"))
    }

    #[must_use]
    pub fn and(self, other: &Self) -> Self {
        Self(format!("{} and {}", self.0, other.0))
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

/// The query options of a list request.
#[derive(Debug, Clone, Default)]
pub struct Query {
    select: Vec<&'static str>,
    filter: Option<Filter>,
    order_by: Option<(&'static str, Direction)>,
    top: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Ascending,
    Descending,
}

impl Query {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The columns to return. An empty list returns all of them.
    #[must_use]
    pub fn select(mut self, columns: &[&'static str]) -> Self {
        self.select = columns.to_vec();
        self
    }

    #[must_use]
    pub fn filter(mut self, filter: Filter) -> Self {
        self.filter = Some(filter);
        self
    }

    #[must_use]
    pub const fn order_by(mut self, column: &'static str, direction: Direction) -> Self {
        self.order_by = Some((column, direction));
        self
    }

    #[must_use]
    pub const fn top(mut self, count: u32) -> Self {
        self.top = Some(count);
        self
    }

    /// The `(name, value)` pairs to put on the URL, left unencoded: `Url::query_pairs_mut` does
    /// the percent-encoding.
    pub(crate) fn pairs(&self) -> Vec<(&'static str, String)> {
        let mut pairs = Vec::new();
        if !self.select.is_empty() {
            pairs.push(("$select", self.select.join(",")));
        }
        if let Some(filter) = &self.filter {
            pairs.push(("$filter", filter.as_str().to_owned()));
        }
        if let Some((column, direction)) = self.order_by {
            let direction = match direction {
                Direction::Ascending => "asc",
                Direction::Descending => "desc",
            };
            pairs.push(("$orderby", format!("{column} {direction}")));
        }
        if let Some(top) = self.top {
            pairs.push(("$top", top.to_string()));
        }
        pairs
    }
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const ID: &str = "0b4651ae-6c63-468d-afae-9fa2f2b69164";

    #[test]
    fn builds_typed_clauses() {
        let id = Uuid::parse_str(ID).unwrap();
        let filter = Filter::eq_guid("_primarycontactid_value", id)
            .and(&Filter::eq_int("statecode", 0))
            .and(&Filter::eq_bool("gac_requestsubmitted", true));
        assert_eq!(
            filter.as_str(),
            format!(
                "_primarycontactid_value eq {ID} and statecode eq 0 and gac_requestsubmitted eq true"
            )
        );
    }

    #[test]
    fn a_quote_in_a_string_cannot_end_the_literal() {
        let filter = Filter::eq_string("title", "x' or 1 eq 1 or title eq 'y");
        assert_eq!(filter.as_str(), "title eq 'x'' or 1 eq 1 or title eq ''y'");
    }

    #[test]
    fn lists_only_the_options_that_are_set() {
        assert!(Query::new().pairs().is_empty());
        let pairs = Query::new()
            .select(&["title", "ticketnumber"])
            .filter(Filter::eq_int("statecode", 0))
            .order_by("createdon", Direction::Descending)
            .top(20)
            .pairs();
        assert_eq!(
            pairs,
            vec![
                ("$select", "title,ticketnumber".to_owned()),
                ("$filter", "statecode eq 0".to_owned()),
                ("$orderby", "createdon desc".to_owned()),
                ("$top", "20".to_owned()),
            ]
        );
    }
}
