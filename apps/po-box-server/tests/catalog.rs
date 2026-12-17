//! Changing the products and projects over real HTTP: who may, what is refused and why, and that a
//! saved change is stored (what a restart reads) and in use at once.

// A failed unwrap is the failed assertion in a test.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::sync::Arc;

use po_box_server::{catalog_repository::CatalogRow, product_admin::ROLE_PRODUCT_EDITOR};
use serde_json::{Value, json};
use support::{OTHER_ACCOUNT, OWNER_ACCOUNT, start, start_with_sessions};

const CATALOG: &str = "/catalog";

/// A product that is valid in the harness's catalogue, as a new entry.
fn new_product() -> Value {
    json!({
        "id": "newbie",
        "name": "Newbie",
        "summary": "A new product.",
        "description": "What the assistant reads.",
        "kind": "product",
        "jira_projects": [{
            "project_key": "IMPL"
        }],
        "repositories": [{
            "id": null, "name": null, "description": null,
            "repo": "acme/newbie", "paths": ["README.md"], "source_digest": false, "read": true
        }]
    })
}

/// A project with two repositories, valid in the harness's catalogue, as a new entry.
fn new_project() -> Value {
    let repository = |id: &str| {
        json!({
            "id": id, "name": id, "description": format!("The {id}."),
            "repo": format!("acme/{id}"), "paths": ["README.md"], "source_digest": false,
            "read": true
        })
    };
    json!({
        "id": "delta",
        "name": "Delta",
        "summary": "A new project.",
        "description": "What the assistant reads.",
        "kind": "project",
        "jira_projects": [{
            "project_key": "FDP"
        }],
        "repositories": [repository("delta-web"), repository("delta-api")]
    })
}

/// The ids that are stored, in the order a restart would serve them.
fn ids_stored(h: &support::Harness) -> Vec<String> {
    h.restarted()
        .all()
        .iter()
        .map(|product| product.id.clone())
        .collect()
}

/// What is stored, to compare with what is stored after a refused change.
fn stored(h: &support::Harness) -> Vec<CatalogRow> {
    h.stored()
}

/// The inputs a refused change names, in order.
fn fields(body: &Value) -> Vec<&str> {
    body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|problem| problem["field"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn an_editor_reads_every_setting_of_every_product_and_project() {
    let h = start().await;

    let (status, body) = h.get(CATALOG).await;

    assert_eq!(status, 200);
    let entries = body.as_array().unwrap();
    let ids: Vec<&str> = entries.iter().map(|e| e["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["gamma", "alpha", "beta"]);
    let gamma = &entries[0];
    assert_eq!(gamma["kind"], "project");
    assert_eq!(
        gamma["jira_projects"]
            .as_array()
            .unwrap()
            .iter()
            .map(|board| board["project_key"].clone())
            .collect::<Vec<_>>(),
        [json!("IMPL"), json!("IMG")]
    );
    assert_eq!(gamma["repositories"].as_array().unwrap().len(), 3);
    assert_eq!(gamma["repositories"][2]["read"], false);
    // What the menu is not allowed to show comes with the settings an editor works on.
    assert_eq!(entries[1]["description"], "The alpha product.");
}

#[tokio::test]
async fn an_account_without_the_editor_role_is_refused_on_every_route_and_nothing_changes() {
    let h = start_with_sessions().await;
    h.jira.set_consent_user(OTHER_ACCOUNT);
    h.connect("/").await;
    let before = stored(&h);

    let results = [
        h.get(CATALOG).await.0,
        h.get(&format!("{CATALOG}/changes")).await.0,
        h.post(CATALOG, &new_product()).await.0,
        h.put(&format!("{CATALOG}/alpha"), &new_product()).await.0,
        h.delete(&format!("{CATALOG}/alpha")).await.0,
    ];

    assert_eq!(results, [403; 5]);
    assert_eq!(stored(&h), before);
    // They can still see the menu everyone sees.
    assert_eq!(h.get("/products").await.0, 200);
}

#[tokio::test]
async fn without_a_session_the_routes_answer_unauthorized_and_nothing_changes() {
    let h = start_with_sessions().await;
    let before = stored(&h);

    assert_eq!(h.get(CATALOG).await.0, 401);
    assert_eq!(h.get(&format!("{CATALOG}/changes")).await.0, 401);
    assert_eq!(h.post(CATALOG, &new_product()).await.0, 401);
    assert_eq!(h.delete(&format!("{CATALOG}/alpha")).await.0, 401);

    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn an_added_product_is_in_the_menu_at_once_and_stored_for_a_restart_to_read() {
    let h = start().await;

    let (status, saved) = h.post(CATALOG, &new_product()).await;

    assert_eq!(status, 201, "{saved}");
    assert_eq!(saved["id"], "newbie");
    let (_, menu) = h.get("/products").await;
    let listed = menu
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "newbie")
        .unwrap();
    assert_eq!(listed["boards"], json!(["IMPL"]));
    assert!(ids_stored(&h).contains(&"newbie".to_owned()));
}

#[tokio::test]
async fn an_added_project_keeps_each_of_its_repositories() {
    let h = start().await;

    let (status, saved) = h.post(CATALOG, &new_project()).await;

    assert_eq!(status, 201, "{saved}");
    let names: Vec<&str> = saved["repositories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["repo"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["acme/delta-web", "acme/delta-api"]);
    // Projects are listed before products, wherever the new one was added.
    assert_eq!(ids_stored(&h)[..2], ["gamma", "delta"]);
}

#[tokio::test]
async fn an_edit_is_stored_and_in_the_menu_and_a_new_id_renames_it() {
    let h = start().await;
    let mut entry = h.get(CATALOG).await.1[1].clone();
    entry["name"] = json!("Alpha, edited");
    entry["jira_projects"][0]["project_key"] = json!("IMG");
    entry["id"] = json!("alpha-two");

    let (status, saved) = h.put_current(&format!("{CATALOG}/alpha"), &entry).await;

    assert_eq!(status, 200, "{saved}");
    let (_, menu) = h.get("/products").await;
    let ids: Vec<&str> = menu
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["gamma", "alpha-two", "beta"]);
    let restarted = h.restarted();
    assert_eq!(restarted.get("alpha-two").unwrap().name, "Alpha, edited");
    assert_eq!(saved["jira_projects"][0]["project_key"], "IMG");
    assert!(restarted.get("alpha").is_none());
}

#[tokio::test]
async fn an_id_that_exists_is_refused_naming_the_id_and_nothing_is_stored() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["id"] = json!("alpha");

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["id"]);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_repository_that_is_not_owner_slash_name_is_refused_naming_the_repository() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["repositories"][0]["repo"] = json!("newbie");

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["repositories[0].repo"]);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_repository_outside_the_allowed_organisations_is_refused_naming_the_repository() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["repositories"][0]["repo"] = json!("elsewhere/newbie");

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["repositories[0].repo"]);
    assert!(
        body["problems"][0]["message"]
            .as_str()
            .unwrap()
            .contains("acme")
    );
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_jira_project_key_that_is_not_upper_case_letters_and_digits_is_refused_naming_it() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["jira_projects"][0]["project_key"] = json!("impl");

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["jira_projects[0].project_key"]);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn an_entry_with_no_board_is_refused_naming_the_boards() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["jira_projects"] = json!([]);

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["jira_projects"]);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_project_with_no_repositories_is_refused_naming_the_repositories() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_project();
    entry["repositories"] = json!([]);

    let (status, body) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(fields(&body), ["repositories"]);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn issue_types_are_not_part_of_an_entry_since_every_board_uses_jiras_four() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["jira_projects"][0]["issue_types"] = json!({"task": "Task"});

    let (status, _) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_field_an_entry_does_not_have_is_not_accepted() {
    let h = start().await;
    let before = stored(&h);
    let mut entry = new_product();
    entry["board_id"] = json!(41);

    let (status, _) = h.post(CATALOG, &entry).await;

    assert_eq!(status, 422);
    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn a_removed_product_is_gone_from_the_menu_and_from_what_is_stored() {
    let h = start().await;

    let (status, _) = h.delete_current(&format!("{CATALOG}/beta")).await;

    assert_eq!(status, 204);
    let (_, menu) = h.get("/products").await;
    assert!(menu.as_array().unwrap().iter().all(|p| p["id"] != "beta"));
    assert!(!ids_stored(&h).contains(&"beta".to_owned()));
}

#[tokio::test]
async fn the_last_product_can_be_removed_and_an_empty_list_takes_a_new_one() {
    // What a new environment is: no products, until an editor (or the seeding tool) adds some.
    let h = start().await;
    for id in ["beta", "alpha", "gamma"] {
        assert_eq!(h.delete_current(&format!("{CATALOG}/{id}")).await.0, 204);
    }

    let (status, menu) = h.get("/products").await;
    assert_eq!(status, 200);
    assert!(menu.as_array().unwrap().is_empty());
    assert!(ids_stored(&h).is_empty());

    let (status, _) = h.post(CATALOG, &new_product()).await;
    assert_eq!(status, 201);
    assert_eq!(ids_stored(&h), [new_product()["id"].as_str().unwrap()]);
}

#[tokio::test]
async fn changing_or_removing_something_that_does_not_exist_is_not_found() {
    let h = start().await;
    let before = stored(&h);

    assert_eq!(
        h.put_with(&format!("{CATALOG}/nope"), &new_product(), Some("any"))
            .await
            .0,
        404
    );
    assert_eq!(
        h.delete_with(&format!("{CATALOG}/nope"), Some("any"))
            .await
            .0,
        404
    );

    assert_eq!(stored(&h), before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn saves_at_the_same_time_are_all_kept_and_each_is_stored_once() {
    let h = Arc::new(start().await);
    let saves: Vec<_> = (0..12)
        .map(|n| {
            let h = Arc::clone(&h);
            tokio::spawn(async move {
                let mut entry = new_product();
                entry["id"] = json!(format!("extra-{n}"));
                entry["repositories"][0]["repo"] = json!(format!("acme/extra-{n}"));
                h.post(CATALOG, &entry).await.0
            })
        })
        .collect();
    for save in saves {
        assert_eq!(save.await.unwrap(), 201);
    }

    // The three it started with and every one that was added are stored, each at a place of its own.
    assert_eq!(ids_stored(&h).len(), 15);
    let mut positions: Vec<_> = h.stored().iter().map(|row| row.position).collect();
    positions.sort_unstable();
    positions.dedup();
    assert_eq!(positions.len(), 15);
}

#[tokio::test]
async fn a_change_is_recorded_by_who_made_it_and_which_inputs_changed_never_their_content() {
    let h = start().await;
    let mut entry = h.get(CATALOG).await.1[1].clone();
    entry["name"] = json!("Alpha, edited");
    entry["description"] = json!("SECRET-NEW-DESCRIPTION");
    assert_eq!(
        h.put_current(&format!("{CATALOG}/alpha"), &entry).await.0,
        200
    );
    assert_eq!(h.post(CATALOG, &new_product()).await.0, 201);
    assert_eq!(h.delete_current(&format!("{CATALOG}/beta")).await.0, 204);

    let (status, changes) = h.get(&format!("{CATALOG}/changes")).await;

    assert_eq!(status, 200, "{changes}");
    let seen: Vec<(&str, &str)> = changes["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            (
                c["action"].as_str().unwrap(),
                c["product_id"].as_str().unwrap(),
            )
        })
        .collect();
    // Newest first.
    assert_eq!(
        seen,
        [
            ("removed", "beta"),
            ("added", "newbie"),
            ("changed", "alpha")
        ]
    );
    assert_eq!(
        changes["items"][2]["fields"],
        json!(["name", "description"])
    );
    assert_eq!(changes["items"][2]["editor"], "acc-owner");
    assert!(changes["items"][2]["at"].as_u64().unwrap() > 0);
    assert!(!changes.to_string().contains("SECRET"), "{changes}");
}

#[tokio::test]
async fn a_refused_change_is_not_recorded() {
    let h = start().await;
    let mut taken = new_product();
    taken["id"] = json!("alpha");
    assert_eq!(h.post(CATALOG, &taken).await.0, 422);

    let (_, changes) = h.get(&format!("{CATALOG}/changes")).await;

    assert_eq!(changes["items"], json!([]));
    assert_eq!(changes["total"], 0);
}

#[tokio::test]
async fn the_record_of_changes_is_listed_a_page_at_a_time_with_the_total() {
    let h = start().await;
    let mut entry = h.get(CATALOG).await.1[1].clone();
    entry["name"] = json!("Alpha, edited");
    assert_eq!(
        h.put_current(&format!("{CATALOG}/alpha"), &entry).await.0,
        200
    );
    assert_eq!(h.post(CATALOG, &new_product()).await.0, 201);
    assert_eq!(h.delete_current(&format!("{CATALOG}/beta")).await.0, 204);

    let (status, second) = h
        .get(&format!("{CATALOG}/changes?page=2&page_size=2"))
        .await;

    assert_eq!(status, 200, "{second}");
    assert_eq!(second["total"], 3);
    assert_eq!(
        (second["page"].clone(), second["page_size"].clone()),
        (json!(2), json!(2))
    );
    // Newest first: page 1 holds the removal and the addition, page 2 the oldest change.
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert_eq!(second["items"][0]["action"], "changed");
    assert_eq!(
        h.get(&format!("{CATALOG}/changes?page=9")).await.1["items"],
        json!([])
    );
}

#[tokio::test]
async fn a_page_of_the_record_that_cannot_be_is_refused() {
    let h = start().await;

    for query in ["page=0", "page_size=0", "page_size=101"] {
        let (status, body) = h.get(&format!("{CATALOG}/changes?{query}")).await;

        assert_eq!(status, 422, "{query}: {body}");
    }
}

#[tokio::test]
async fn removing_a_product_drops_the_text_built_from_its_repository_and_leaves_the_others() {
    let h = start().await;
    // A project's repository is stored under `<project>--<repository>`.
    for name in ["alpha.md", "alpha.build.json", "gamma--web.md"] {
        std::fs::write(h.context_dir().join(name), "built text").unwrap();
    }

    assert_eq!(h.delete_current(&format!("{CATALOG}/alpha")).await.0, 204);

    assert!(!h.context_dir().join("alpha.md").exists());
    assert!(!h.context_dir().join("alpha.build.json").exists());
    assert!(h.context_dir().join("gamma--web.md").exists());
}

#[tokio::test]
async fn renaming_a_product_drops_the_text_built_under_its_old_id() {
    let h = start().await;
    std::fs::write(h.context_dir().join("alpha.md"), "built text").unwrap();
    let mut entry = h.get(CATALOG).await.1[1].clone();
    entry["id"] = json!("alpha-two");

    assert_eq!(
        h.put_current(&format!("{CATALOG}/alpha"), &entry).await.0,
        200
    );

    assert!(!h.context_dir().join("alpha.md").exists());
}

#[tokio::test]
async fn a_name_summary_or_description_over_500_characters_is_refused_naming_the_input() {
    let h = start().await;
    let before = stored(&h);
    for (input, expected) in [
        ("name", "name"),
        ("summary", "summary"),
        ("description", "description"),
    ] {
        let mut entry = new_product();
        entry[input] = json!("x".repeat(501));

        let (status, body) = h.post(CATALOG, &entry).await;

        assert_eq!(status, 422, "{input}: {body}");
        assert_eq!(fields(&body), [expected]);
    }
    let mut at_the_cap = new_product();
    at_the_cap["description"] = json!("x".repeat(500));
    assert_eq!(h.post(CATALOG, &at_the_cap).await.0, 201);
    assert_ne!(stored(&h), before);
}

#[tokio::test]
async fn an_account_given_the_role_in_the_database_may_edit_at_the_next_request() {
    let h = start_with_sessions().await;
    h.jira.set_consent_user(OTHER_ACCOUNT);
    h.connect("/").await;
    assert_eq!(h.get(CATALOG).await.0, 403);

    // As whoever runs the database would: a row, not a new sign-in.
    h.roles.grant(OTHER_ACCOUNT, ROLE_PRODUCT_EDITOR);

    assert_eq!(h.get(CATALOG).await.0, 200);
    assert_eq!(h.post(CATALOG, &new_product()).await.0, 201);
}

#[tokio::test]
async fn an_editor_whose_role_is_taken_away_is_refused_at_the_next_request_in_the_same_session() {
    let h = start_with_sessions().await;
    h.connect("/").await;
    assert_eq!(h.get(CATALOG).await.0, 200);
    let before = stored(&h);

    h.roles.revoke(OWNER_ACCOUNT, ROLE_PRODUCT_EDITOR);

    assert_eq!(h.get(CATALOG).await.0, 403);
    assert_eq!(h.post(CATALOG, &new_product()).await.0, 403);
    assert_eq!(h.delete(&format!("{CATALOG}/alpha")).await.0, 403);
    assert_eq!(stored(&h), before);
    // Still signed in, and still able to see the menu everyone sees.
    assert_eq!(h.get("/products").await.0, 200);
}

#[tokio::test]
async fn a_role_is_not_a_license_for_another_role_only_the_editor_role_opens_the_routes() {
    let h = start_with_sessions().await;
    h.jira.set_consent_user(OTHER_ACCOUNT);
    h.connect("/").await;
    h.roles.grant(OTHER_ACCOUNT, "schema-curator");

    assert_eq!(h.get(CATALOG).await.0, 403);
}

// --- Two editors, and a database that is down -------------------------------------------------

#[tokio::test]
async fn a_change_made_from_an_out_of_date_copy_is_refused_and_does_not_undo_the_other() {
    let h = start().await;
    // Two editors open "alpha" at the same moment: both hold this revision.
    let opened = h.revision_of("alpha").await;
    let mut first = h.get(CATALOG).await.1[1].clone();
    first["description"] = json!("The first editor's description.");
    first.as_object_mut().unwrap().remove("revision");
    let mut second = first.clone();
    second["description"] = json!("The alpha product.");
    second["name"] = json!("Alpha, renamed by the second editor");
    assert_eq!(
        h.put_with(&format!("{CATALOG}/alpha"), &first, Some(&opened))
            .await
            .0,
        200
    );
    let after_first = stored(&h);

    let (status, body) = h
        .put_with(&format!("{CATALOG}/alpha"), &second, Some(&opened))
        .await;

    assert_eq!(status, 412, "{body}");
    assert!(
        body["error"].as_str().unwrap().contains("someone else"),
        "{body}"
    );
    assert_eq!(stored(&h), after_first);
    assert_eq!(
        h.delete_with(&format!("{CATALOG}/alpha"), Some(&opened))
            .await
            .0,
        412
    );
    assert_eq!(stored(&h), after_first);
}

#[tokio::test]
async fn a_change_that_says_nothing_about_the_version_it_starts_from_is_refused() {
    let h = start().await;
    let before = stored(&h);

    for revision in [None, Some(""), Some("\"\"")] {
        assert_eq!(
            h.put_with(&format!("{CATALOG}/alpha"), &new_product(), revision)
                .await
                .0,
            428
        );
        assert_eq!(
            h.delete_with(&format!("{CATALOG}/alpha"), revision).await.0,
            428
        );
    }

    assert_eq!(stored(&h), before);
}

#[tokio::test]
async fn the_revision_may_be_sent_in_quotes_as_http_writes_an_etag() {
    let h = start().await;
    let quoted = format!("\"{}\"", h.revision_of("beta").await);

    assert_eq!(
        h.delete_with(&format!("{CATALOG}/beta"), Some(&quoted))
            .await
            .0,
        204
    );
}

#[tokio::test]
async fn when_the_database_cannot_store_a_change_the_answer_is_500_and_nothing_changes() {
    let h = start().await;
    let before = stored(&h);
    let revision = h.revision_of("beta").await;
    h.catalog_down
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let (added, added_body) = h.post(CATALOG, &new_product()).await;
    let (replaced, _) = h
        .put_with(&format!("{CATALOG}/beta"), &new_product(), Some(&revision))
        .await;
    let (removed, removed_body) = h
        .delete_with(&format!("{CATALOG}/beta"), Some(&revision))
        .await;

    assert_eq!((added, replaced, removed), (500, 500, 500));
    // The answer says nothing of the database: its address or error would be for the log.
    for body in [added_body, removed_body] {
        let text = body["error"].as_str().unwrap();
        assert!(text.contains("could not be saved"), "{text}");
        assert!(!text.contains("database is down"), "{text}");
    }
    assert_eq!(stored(&h), before);
    // And the list in use is the one before, so the menu still shows what a restart would.
    let (_, menu) = h.get("/products").await;
    assert!(menu.as_array().unwrap().iter().any(|p| p["id"] == "beta"));
}

#[tokio::test]
async fn when_the_record_of_changes_cannot_be_read_the_answer_is_500() {
    let h = start().await;
    h.catalog_down
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let (status, body) = h.get(&format!("{CATALOG}/changes")).await;

    assert_eq!(status, 500, "{body}");
    assert!(
        !body["error"].as_str().unwrap().contains("database is down"),
        "{body}"
    );
}

#[tokio::test]
async fn when_the_roles_cannot_be_read_the_request_is_refused_not_let_through() {
    let h = start_with_sessions().await;
    h.connect("/").await;
    assert_eq!(h.get(CATALOG).await.0, 200);
    h.roles_down
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let (list, _) = h.get(CATALOG).await;
    let (add, _) = h.post(CATALOG, &new_product()).await;

    // Neither a 403 (which would say the person lacks the role) nor a pass-through.
    assert_eq!((list, add), (500, 500));
}
