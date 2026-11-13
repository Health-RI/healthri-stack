//! Paging for list endpoints: the one place that decides what `page` and `page_size` may be.
//!
//! Every list that can grow is paged by the server (see the repository's `AGENTS.md`): the client
//! asks for a page, the server answers with that page and the total across all of them, and nothing
//! ever returns "everything that matches". Parameters from a URL are anyone's to edit, so a page
//! that makes no sense is an error rather than being quietly corrected: a client that asks for
//! page 0 or a page of a million items has a bug worth hearing about.

use serde::Deserialize;

use crate::error::AppError;

/// How many items a page holds when the request doesn't say.
pub const DEFAULT_PAGE_SIZE: u32 = 25;

/// The most items a page may hold: the bound that keeps one request cheap.
pub const MAX_PAGE_SIZE: u32 = 100;

/// The `page` and `page_size` parameters of a list request, as they arrive in the URL; see
/// [`PageRequest::new`] for what they may be.
#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PageQuery {
    /// The page to return, counting from 1. Absent means the first.
    page: Option<u32>,
    /// How many items a page holds, at most 100. Absent means 25.
    page_size: Option<u32>,
}

impl PageQuery {
    /// The page asked for.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::InvalidRequest`] for a page that makes no sense.
    pub fn request(&self) -> Result<PageRequest, AppError> {
        PageRequest::new(self.page, self.page_size)
    }
}

/// A validated request for one page, counting from 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PageRequest {
    page: u32,
    page_size: u32,
}

impl PageRequest {
    /// Reads the `page` and `page_size` of a request, applying the defaults for what is absent.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::InvalidRequest`] for a page below 1 or a page size outside
    /// `1..=MAX_PAGE_SIZE`.
    pub fn new(page: Option<u32>, page_size: Option<u32>) -> Result<Self, AppError> {
        let page = page.unwrap_or(1);
        let page_size = page_size.unwrap_or(DEFAULT_PAGE_SIZE);
        if page == 0 {
            return Err(AppError::InvalidRequest("page starts at 1".to_owned()));
        }
        if page_size == 0 || page_size > MAX_PAGE_SIZE {
            return Err(AppError::InvalidRequest(format!(
                "page_size must be between 1 and {MAX_PAGE_SIZE}"
            )));
        }
        Ok(Self { page, page_size })
    }

    #[must_use]
    pub const fn page(self) -> u32 {
        self.page
    }

    #[must_use]
    pub const fn page_size(self) -> u32 {
        self.page_size
    }

    /// How many items to ask the database for.
    #[must_use]
    pub fn limit(self) -> i64 {
        i64::from(self.page_size)
    }

    /// How many items come before this page.
    #[must_use]
    pub fn offset(self) -> i64 {
        i64::from(self.page - 1) * i64::from(self.page_size)
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn defaults_to_the_first_page_of_the_usual_size() {
        let request = PageRequest::new(None, None).expect("valid");
        assert_eq!(
            (request.page(), request.page_size()),
            (1, DEFAULT_PAGE_SIZE)
        );
        assert_eq!(request.offset(), 0);
    }

    #[test]
    fn counts_the_items_before_a_page() {
        let request = PageRequest::new(Some(3), Some(10)).expect("valid");
        assert_eq!((request.limit(), request.offset()), (10, 20));
    }

    #[test]
    fn refuses_a_page_that_makes_no_sense() {
        assert!(PageRequest::new(Some(0), None).is_err());
        assert!(PageRequest::new(None, Some(0)).is_err());
        assert!(PageRequest::new(None, Some(MAX_PAGE_SIZE + 1)).is_err());
        assert!(PageRequest::new(None, Some(MAX_PAGE_SIZE)).is_ok());
    }
}
