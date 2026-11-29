use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use anyhow::{Context, Result, ensure};
use librqbit::{
    ManagedTorrentShared, TorrentMetadata,
    storage::{PieceAdmission, StorageFactory, StorageFactoryExt, TorrentStorage},
};
use librqbit_core::lengths::ValidPieceIndex;

#[derive(Clone)]
pub(super) struct PlaybackCacheFactory {
    root: PathBuf,
    limit_bytes: u64,
}

impl PlaybackCacheFactory {
    pub(super) fn new(root: PathBuf, limit_bytes: u64) -> Self {
        Self { root, limit_bytes }
    }
}

impl StorageFactory for PlaybackCacheFactory {
    type Storage = PlaybackCache;

    fn create(
        &self,
        shared: &ManagedTorrentShared,
        metadata: &TorrentMetadata,
    ) -> Result<Self::Storage> {
        ensure!(
            self.limit_bytes > 0,
            "playback cache limit must be positive"
        );
        let infohash = shared.info_hash.as_string();
        ensure!(
            infohash.len() == 40 && infohash.bytes().all(|b| b.is_ascii_hexdigit()),
            "invalid torrent identity for playback cache"
        );
        let torrent_root = self.root.join(infohash);
        let lengths = metadata.lengths();
        let piece_sizes = lengths
            .iter_piece_infos()
            .map(|piece| piece.len as u64)
            .collect::<Vec<_>>();
        let piece_length = lengths.default_piece_length() as u64;
        ensure!(
            self.limit_bytes >= piece_sizes.iter().copied().max().unwrap_or(piece_length),
            "playback cache limit must fit at least one torrent piece"
        );
        let files = metadata
            .file_infos
            .iter()
            .map(|file| FileLayout {
                offset: file.offset_in_torrent,
                length: file.len,
            })
            .collect();
        let piece_indices = lengths
            .iter_piece_infos()
            .map(|piece| piece.piece_index)
            .collect();

        Ok(PlaybackCache {
            inner: Arc::new(Mutex::new(CacheState {
                root: torrent_root,
                limit_bytes: self.limit_bytes,
                piece_length,
                piece_sizes,
                piece_indices,
                files,
                pieces: HashMap::new(),
                pending_evictions: HashMap::new(),
                streams: HashMap::new(),
                access_clock: 0,
            })),
        })
    }

    fn clone_box(&self) -> librqbit::storage::BoxStorageFactory {
        self.clone().boxed()
    }
}

#[derive(Clone)]
pub(super) struct PlaybackCache {
    inner: Arc<Mutex<CacheState>>,
}

struct CacheState {
    root: PathBuf,
    limit_bytes: u64,
    piece_length: u64,
    piece_sizes: Vec<u64>,
    piece_indices: Vec<ValidPieceIndex>,
    files: Vec<FileLayout>,
    pieces: HashMap<usize, CachedPiece>,
    pending_evictions: HashMap<usize, CachedPiece>,
    streams: HashMap<usize, StreamWindow>,
    access_clock: u64,
}

#[derive(Clone, Copy)]
struct FileLayout {
    offset: u64,
    length: u64,
}

struct CachedPiece {
    path: PathBuf,
    budget_bytes: u64,
    complete: bool,
    last_access: u64,
}

#[derive(Clone, Copy)]
struct StreamWindow {
    file_id: usize,
    position: u64,
    read_ahead_bytes: u64,
}

impl CacheState {
    fn touch(&mut self, piece: usize) {
        self.access_clock = self.access_clock.saturating_add(1);
        if let Some(entry) = self.pieces.get_mut(&piece) {
            entry.last_access = self.access_clock;
        }
    }

    fn active_pieces(&self) -> HashSet<usize> {
        let mut active = HashSet::new();
        let readers = self.streams.len().max(1) as u64;
        let behind = (self.limit_bytes / readers) / 8;
        for window in self.streams.values() {
            let Some(file) = self.files.get(window.file_id) else {
                continue;
            };
            if file.length == 0 {
                continue;
            }
            let start_in_file = window.position.saturating_sub(behind);
            let end_in_file = window
                .position
                .saturating_add(window.read_ahead_bytes / readers)
                .min(file.length);
            let start = file.offset.saturating_add(start_in_file) / self.piece_length;
            let end_byte = file.offset.saturating_add(end_in_file);
            let end = end_byte.div_ceil(self.piece_length);
            active.extend((start as usize)..(end as usize));

            // Container indexes and headers may be outside the active playback window.
            // Keep the first two and last two pieces for each currently streamed file; these
            // pieces still count against the same hard cache budget.
            let first = (file.offset / self.piece_length) as usize;
            let last = ((file.offset + file.length.saturating_sub(1)) / self.piece_length) as usize;
            for piece in first..=(first + 1).min(last) {
                active.insert(piece);
            }
            let tail_start = last.saturating_sub(1).max(first);
            for piece in tail_start..=last {
                active.insert(piece);
            }
        }
        active
    }

    fn remove_piece(&mut self, piece: usize) -> Result<()> {
        if let Some(entry) = self.pieces.remove(&piece) {
            match fs::remove_file(&entry.path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error).context("evict cached torrent piece"),
            }
        }
        Ok(())
    }

    fn piece_path(&self, index: usize) -> PathBuf {
        self.root.join(format!("{index}.piece"))
    }
}

impl TorrentStorage for PlaybackCache {
    fn starts_empty(&self) -> bool {
        true
    }

    fn init(&mut self, _shared: &ManagedTorrentShared, _metadata: &TorrentMetadata) -> Result<()> {
        let state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Ok(metadata) = fs::symlink_metadata(&state.root) {
            ensure!(
                metadata.is_dir() && !metadata.file_type().is_symlink(),
                "unsafe playback cache root"
            );
            fs::remove_dir_all(&state.root).context("clear retained playback piece cache")?;
        }
        fs::create_dir_all(&state.root).context("create playback piece cache")?;
        Ok(())
    }

    fn pread_exact(&self, file_id: usize, offset: u64, buf: &mut [u8]) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let file = *state
            .files
            .get(file_id)
            .context("unknown playback cache file")?;
        ensure!(
            offset.saturating_add(buf.len() as u64) <= file.length,
            "piece-cache read exceeds file"
        );
        let mut absolute = file.offset + offset;
        let mut written = 0usize;
        while written < buf.len() {
            let index = (absolute / state.piece_length) as usize;
            let in_piece = absolute % state.piece_length;
            let piece_size = *state
                .piece_sizes
                .get(index)
                .context("piece index outside torrent")?;
            let count = (piece_size - in_piece).min((buf.len() - written) as u64) as usize;
            let path = state
                .pieces
                .get(&index)
                .or_else(|| state.pending_evictions.get(&index))
                .map(|piece| piece.path.clone());
            if let Some(path) = path {
                let mut piece_file = File::open(path)?;
                piece_file.seek(SeekFrom::Start(in_piece))?;
                let target = &mut buf[written..written + count];
                let mut read = 0;
                while read < count {
                    match piece_file.read(&mut target[read..]) {
                        Ok(0) => break,
                        Ok(n) => read += n,
                        Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(error) => return Err(error).context("read cached torrent piece"),
                    }
                }
                target[read..].fill(0);
                state.touch(index);
            } else {
                // Uncached pieces are zero-filled for the engine's initial hash check. A piece
                // exposed as verified must always have a corresponding complete cache entry.
                buf[written..written + count].fill(0);
            }
            written += count;
            absolute += count as u64;
        }
        Ok(())
    }

    fn pwrite_all(&self, file_id: usize, offset: u64, buf: &[u8]) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let file = *state
            .files
            .get(file_id)
            .context("unknown playback cache file")?;
        ensure!(
            offset.saturating_add(buf.len() as u64) <= file.length,
            "piece-cache write exceeds file"
        );
        let mut absolute = file.offset + offset;
        let mut consumed = 0usize;
        while consumed < buf.len() {
            let index = (absolute / state.piece_length) as usize;
            let in_piece = absolute % state.piece_length;
            let piece_size = *state
                .piece_sizes
                .get(index)
                .context("piece index outside torrent")?;
            let count = (piece_size - in_piece).min((buf.len() - consumed) as u64) as usize;
            let entry = state
                .pieces
                .get(&index)
                .context("piece was not reserved before write")?;
            let path = entry.path.clone();
            let mut piece_file = OpenOptions::new()
                .create(true)
                .write(true)
                .read(true)
                .open(path)?;
            piece_file.seek(SeekFrom::Start(in_piece))?;
            piece_file.write_all(&buf[consumed..consumed + count])?;
            state.touch(index);
            consumed += count;
            absolute += count as u64;
        }
        Ok(())
    }

    fn remove_file(&self, _file_id: usize, _filename: &Path) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let paths = state
            .pieces
            .values()
            .map(|piece| piece.path.clone())
            .collect::<Vec<_>>();
        let mut paths = paths;
        paths.extend(
            state
                .pending_evictions
                .values()
                .map(|piece| piece.path.clone()),
        );
        state.pieces.clear();
        state.pending_evictions.clear();
        for path in paths {
            match fs::remove_file(path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error).context("release playback cache file"),
            }
        }
        Ok(())
    }

    fn remove_directory_if_empty(&self, _path: &Path) -> Result<()> {
        Ok(())
    }

    fn ensure_file_length(&self, _file_id: usize, _length: u64) -> Result<()> {
        // Playback storage has no full-length sparse media files.
        Ok(())
    }

    fn take(&self) -> Result<Box<dyn TorrentStorage>> {
        Ok(Box::new(self.clone()))
    }

    fn on_piece_completed(&self, piece_index: ValidPieceIndex) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let index = piece_index.get_usize();
        let piece = state
            .pieces
            .get_mut(&index)
            .context("verified piece has no cache reservation")?;
        piece.complete = true;
        Ok(())
    }

    fn prepare_piece(
        &self,
        piece_index: ValidPieceIndex,
        piece_bytes: u64,
    ) -> Result<PieceAdmission> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let index = piece_index.get_usize();
        if state.pieces.contains_key(&index) {
            return Ok(PieceAdmission::Ready(Vec::new()));
        }
        ensure!(
            piece_bytes <= state.limit_bytes,
            "torrent piece exceeds playback cache limit"
        );
        let active = state.active_pieces();
        let mut used = state
            .pieces
            .values()
            .map(|piece| piece.budget_bytes)
            .sum::<u64>();
        let mut candidates = state
            .pieces
            .iter()
            .filter(|(id, piece)| piece.complete && !active.contains(id) && **id != index)
            .map(|(id, piece)| (*id, piece.last_access))
            .collect::<Vec<_>>();
        candidates.sort_unstable_by_key(|(_, accessed)| *accessed);
        let mut evicted = Vec::new();
        for (candidate, _) in candidates {
            if used.saturating_add(piece_bytes) <= state.limit_bytes {
                break;
            }
            let valid = *state
                .piece_indices
                .get(candidate)
                .context("invalid cached piece index")?;
            if let Some(entry) = state.pieces.remove(&candidate) {
                used = used.saturating_sub(entry.budget_bytes);
                state.pending_evictions.insert(candidate, entry);
                evicted.push(valid);
            }
        }
        if used.saturating_add(piece_bytes) > state.limit_bytes {
            for piece in &evicted {
                let index = piece.get_usize();
                if let Some(entry) = state.pending_evictions.remove(&index) {
                    state.pieces.insert(index, entry);
                }
            }
            return Ok(PieceAdmission::Wait);
        }
        state.access_clock = state.access_clock.saturating_add(1);
        let last_access = state.access_clock;
        let path = state.piece_path(index);
        state.pieces.insert(
            index,
            CachedPiece {
                path,
                budget_bytes: piece_bytes,
                complete: false,
                last_access,
            },
        );
        Ok(PieceAdmission::Ready(evicted))
    }

    fn commit_evictions(&self, pieces: &[ValidPieceIndex]) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        for piece in pieces {
            let index = piece.get_usize();
            if let Some(entry) = state.pending_evictions.remove(&index) {
                if state.pieces.contains_key(&index) {
                    continue;
                }
                match fs::remove_file(&entry.path) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => {
                        state.pending_evictions.insert(index, entry);
                        return Err(error).context("commit eviction of playback piece");
                    }
                }
            }
        }
        Ok(())
    }

    fn abandon_piece(&self, piece_index: ValidPieceIndex) -> Result<()> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let index = piece_index.get_usize();
        if state
            .pieces
            .get(&index)
            .is_some_and(|piece| !piece.complete)
        {
            state.remove_piece(index)?;
        }
        Ok(())
    }

    fn update_stream_position(
        &self,
        stream_id: usize,
        file_id: usize,
        offset: u64,
        read_ahead_bytes: u64,
    ) {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        state.streams.insert(
            stream_id,
            StreamWindow {
                file_id,
                position: offset,
                read_ahead_bytes,
            },
        );
    }

    fn remove_stream(&self, stream_id: usize) {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .streams
            .remove(&stream_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(limit: u64) -> (tempfile::TempDir, PlaybackCache, Vec<ValidPieceIndex>) {
        let dir = tempfile::tempdir().unwrap();
        let lengths = librqbit_core::lengths::Lengths::new(100, 4).unwrap();
        let piece_sizes = lengths
            .iter_piece_infos()
            .map(|piece| piece.len as u64)
            .collect::<Vec<_>>();
        let piece_indices = lengths
            .iter_piece_infos()
            .map(|piece| piece.piece_index)
            .collect::<Vec<_>>();
        let cache = PlaybackCache {
            inner: Arc::new(Mutex::new(CacheState {
                root: dir.path().join("torrent"),
                limit_bytes: limit,
                piece_length: 4,
                piece_sizes,
                piece_indices: piece_indices.clone(),
                files: vec![FileLayout {
                    offset: 0,
                    length: 100,
                }],
                pieces: HashMap::new(),
                pending_evictions: HashMap::new(),
                streams: HashMap::new(),
                access_clock: 0,
            })),
        };
        fs::create_dir_all(dir.path().join("torrent")).unwrap();
        (dir, cache, piece_indices)
    }

    fn write_piece(cache: &PlaybackCache, piece: ValidPieceIndex, bytes: &[u8]) {
        match cache.prepare_piece(piece, bytes.len() as u64).unwrap() {
            PieceAdmission::Ready(evicted) => cache.commit_evictions(&evicted).unwrap(),
            PieceAdmission::Wait => panic!("cache should admit fixture piece"),
        }
        cache.pwrite_all(0, piece.get() as u64 * 4, bytes).unwrap();
        cache.on_piece_completed(piece).unwrap();
    }

    fn disk_bytes(root: &Path) -> u64 {
        fs::read_dir(root)
            .unwrap()
            .map(|entry| entry.unwrap().metadata().unwrap().len())
            .sum()
    }

    #[test]
    fn playback_cache_is_bounded_and_seek_refetch_returns_real_bytes() {
        let (dir, cache, pieces) = fixture(16);
        cache.update_stream_position(1, 0, 0, 4);
        for index in 0..4 {
            write_piece(&cache, pieces[index], &[index as u8 + 1; 4]);
        }

        // Advancing the reader releases an old complete piece before reserving the next one.
        cache.update_stream_position(1, 0, 16, 4);
        let evicted = match cache.prepare_piece(pieces[4], 4).unwrap() {
            PieceAdmission::Ready(evicted) => evicted,
            PieceAdmission::Wait => panic!("next playback piece should fit after eviction"),
        };
        assert!(evicted.contains(&pieces[2]));
        cache.commit_evictions(&evicted).unwrap();
        cache.pwrite_all(0, 16, &[5; 4]).unwrap();
        cache.on_piece_completed(pieces[4]).unwrap();
        assert!(disk_bytes(&dir.path().join("torrent")) <= 16);

        // Seeking backwards marks the missing piece active. The engine can reserve and fetch it
        // again, and its verified bytes are what the stream reads after completion.
        cache.update_stream_position(1, 0, 8, 4);
        let evicted = match cache.prepare_piece(pieces[2], 4).unwrap() {
            PieceAdmission::Ready(evicted) => evicted,
            PieceAdmission::Wait => panic!("seek piece should fit after eviction"),
        };
        cache.commit_evictions(&evicted).unwrap();
        cache.pwrite_all(0, 8, &[0xA2; 4]).unwrap();
        cache.on_piece_completed(pieces[2]).unwrap();
        let mut read = [0; 4];
        cache.pread_exact(0, 8, &mut read).unwrap();
        assert_eq!(read, [0xA2; 4]);
        assert!(disk_bytes(&dir.path().join("torrent")) <= 16);
    }

    #[test]
    fn reader_windows_protect_active_pieces_but_not_the_full_file() {
        let (_dir, cache, pieces) = fixture(16);
        cache.update_stream_position(1, 0, 0, 4);
        for index in 0..4 {
            write_piece(&cache, pieces[index], &[index as u8 + 1; 4]);
        }
        cache.update_stream_position(1, 0, 40, 4);
        let evicted = match cache.prepare_piece(pieces[10], 4).unwrap() {
            PieceAdmission::Ready(evicted) => evicted,
            PieceAdmission::Wait => panic!("window-external pieces should be reclaimable"),
        };
        assert!(evicted.contains(&pieces[2]));
        cache.commit_evictions(&evicted).unwrap();
    }
}
