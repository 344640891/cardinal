use super::prelude::*;
use cardinal_sdk::{EventFlag, FsEvent};
use std::sync::atomic::AtomicBool;

static NEVER_STOPPED: AtomicBool = AtomicBool::new(false);

#[test]
fn test_search_empty_returns_all_nodes() {
    let tmp = TempDir::new("search_empty").unwrap();
    fs::File::create(tmp.path().join("a.txt")).unwrap();
    fs::File::create(tmp.path().join("b.txt")).unwrap();
    let cache = SearchCache::walk_fs(tmp.path());
    let all = cache
        .search_empty(CancellationToken::noop())
        .expect("noop cancellation token should not cancel");
    assert_eq!(all.len(), cache.get_total_files());
}

#[test]
fn test_node_path_root_and_child() {
    let tmp = TempDir::new("node_path").unwrap();
    fs::create_dir(tmp.path().join("dir1")).unwrap();
    fs::File::create(tmp.path().join("dir1/file_x")).unwrap();
    let mut cache = SearchCache::walk_fs(tmp.path());
    let idxs = cache.search("file_x").unwrap();
    assert_eq!(idxs.len(), 1);
    let full = cache.node_path(idxs.into_iter().next().unwrap()).unwrap();
    assert!(full.ends_with(PathBuf::from("dir1/file_x")));
}

#[test]
fn test_remove_node_path_nonexistent_returns_none() {
    let tmp = TempDir::new("remove_node_none").unwrap();
    let mut cache = SearchCache::walk_fs(tmp.path());
    // remove_node_path is private via crate; exercise via scan removal scenario
    // create then delete file and ensure second scan removal returns None
    let file = tmp.path().join("temp_remove.txt");
    fs::write(&file, b"x").unwrap();
    let id = cache.last_event_id() + 1;
    cache
        .handle_fs_events(vec![FsEvent {
            path: file.clone(),
            id,
            flag: EventFlag::ItemCreated,
        }])
        .unwrap();
    // delete file and send removal event => handle_fs_events will trigger internal removal
    fs::remove_file(&file).unwrap();
    let id2 = id + 1;
    cache
        .handle_fs_events(vec![FsEvent {
            path: file.clone(),
            id: id2,
            flag: EventFlag::ItemRemoved,
        }])
        .unwrap();
    assert!(cache.search("temp_remove.txt").unwrap().is_empty());
}

#[test]
fn test_expand_file_nodes_fetch_metadata() {
    let tmp = TempDir::new("expand_meta").unwrap();
    fs::write(tmp.path().join("meta.txt"), b"hello world").unwrap();
    let mut cache = SearchCache::walk_fs(tmp.path());
    let idxs = cache.search("meta.txt").unwrap();
    assert_eq!(idxs.len(), 1);
    // First query_files returns metadata None
    let q1 = cache
        .query_files("meta.txt", CancellationToken::noop())
        .expect("query should succeed")
        .expect("noop cancellation token should not cancel");
    assert_eq!(q1.len(), 1);
    assert!(q1[0].metadata.is_none());
    // expand_file_nodes should fetch metadata
    let nodes = cache.expand_file_nodes(&idxs);
    assert_eq!(nodes.len(), 1);
    assert!(
        nodes[0].metadata.is_some(),
        "metadata should be fetched on demand"
    );
    // A second expand should still have metadata (cached)
    let nodes2 = cache.expand_file_nodes(&idxs);
    assert!(nodes2[0].metadata.is_some());
}

#[test]
fn rescanning_a_name_shared_by_two_directories_only_replaces_the_target() {
    let tmp = TempDir::new("shared_name").unwrap();
    for dir in ["left", "right"] {
        fs::create_dir(tmp.path().join(dir)).unwrap();
        fs::write(tmp.path().join(dir).join("shared.txt"), b"old").unwrap();
    }
    // More siblings than matches in the name index, and the target isn't the first match.
    fs::write(tmp.path().join("right/a"), b"").unwrap();
    fs::write(tmp.path().join("right/b"), b"").unwrap();
    let mut cache = SearchCache::walk_fs(tmp.path());
    let path = tmp.path().join("right/shared.txt");
    fs::write(&path, b"changed").unwrap();
    let id = cache.last_event_id() + 1;
    cache
        .handle_fs_events(vec![FsEvent {
            path: path.clone(),
            id,
            flag: EventFlag::ItemModified,
        }])
        .unwrap();

    let matches = cache
        .query_files("shared.txt", CancellationToken::noop())
        .unwrap()
        .unwrap();
    assert_eq!(matches.len(), 2);
    assert!(
        matches
            .iter()
            .any(|node| node.path == tmp.path().join("left/shared.txt"))
    );
    assert!(
        matches
            .iter()
            .any(|node| node.path == path && node.metadata.is_some())
    );
}

#[test]
fn snapshot_can_be_retried_without_consuming_the_live_index() {
    let tmp = TempDir::new("snapshot_retry").unwrap();
    let file = tmp.path().join("a.bin");
    fs::write(&file, b"data").unwrap();
    let cache_path = tmp.path().join("snapshot.zstd");
    let mut cache = SearchCache::walk_fs(tmp.path());
    assert!(cache.flush_snapshot_to_file(&file.join("bad")).is_err());
    cache.flush_snapshot_to_file(&cache_path).unwrap();
    let mut loaded = SearchCache::try_read_persistent_cache(
        tmp.path(),
        &cache_path,
        &vec![],
        &vec![],
        &NEVER_STOPPED,
    )
    .unwrap();
    assert_eq!(loaded.last_event_id(), cache.last_event_id());
    for index in [&mut cache, &mut loaded] {
        let matches = index.search("a.bin").unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(index.node_path(matches[0]).unwrap(), file);
    }
}

#[test]
fn test_persistent_roundtrip() {
    let tmp = TempDir::new("persist_round").unwrap();
    fs::write(tmp.path().join("a.bin"), b"data").unwrap();
    let cache_path = tmp.path().join("cache.zstd");
    let cache = SearchCache::walk_fs(tmp.path());
    let original_total = cache.get_total_files();
    cache.flush_to_file(&cache_path).unwrap();
    let loaded = SearchCache::try_read_persistent_cache(
        tmp.path(),
        &cache_path,
        &Vec::new(),
        &Vec::new(),
        &NEVER_STOPPED,
    )
    .unwrap();
    assert_eq!(loaded.get_total_files(), original_total);
}
