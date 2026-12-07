/** Manually move a song out of the wrong release and into its empty slot. */

import { useState } from 'react';

import type {
  LibraryV2AlbumDetail,
  LibraryV2AlbumListItem,
  LibraryV2Track,
} from '../../library/-library-v2.types';
import type { LibrarySong } from '../../library/-library-v2.songs';
import type { SlotMovePreview } from '../../library/-library-v2.slot-move';

import {
  fetchLibraryV2Album,
  fetchLibraryV2Albums,
  materializeLibraryV2MissingTrack,
} from '../../library/-library-v2.api';
import {
  applySlotMove,
  previewSlotMove,
  searchSlotMoveCandidates,
} from '../../library/-library-v2.slot-move';
import { ToolCard } from './tool-card';

function toast(message: string, kind = 'info') {
  window.showToast?.(message, kind);
}

function trackPosition(track: Pick<LibraryV2Track, 'disc_number' | 'track_number'>): string {
  const disc = track.disc_number && track.disc_number > 1 ? `Disc ${track.disc_number}, ` : '';
  return `${disc}Track ${track.track_number ?? '?'}`;
}

function ReleaseRepairPreview({ preview }: { preview: SlotMovePreview }) {
  return (
    <div className="release-repair-preview" aria-live="polite">
      <strong>
        {preview.source.title} — {preview.source.album_title} → {preview.target.title} —{' '}
        {preview.target.album_title}
      </strong>
      <span>{preview.source.files.length} file(s) will move into the selected track slot.</span>
      {preview.source_album_left_empty ? (
        <span>The source release will leave your library when the move finishes.</span>
      ) : null}
      {preview.read_only ? (
        <span>{preview.path.reason}</span>
      ) : preview.path.new ? (
        <span className="release-repair-path" title={preview.path.new}>
          File location after move: {preview.path.new}
        </span>
      ) : (
        <span>{preview.path.reason || 'The file will stay where it is.'}</span>
      )}
      {preview.path.collision ? (
        <span>The destination path is occupied, so the file will stay where it is.</span>
      ) : null}
      {preview.tags.changes.length ? (
        <details>
          <summary>{preview.tags.changes.length} tag change(s)</summary>
          <ul>
            {preview.tags.changes.map((change) => (
              <li key={change.field}>
                {change.field}: {String(change.from ?? '—')} → {String(change.to ?? '—')}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {preview.tags.error ? <span>Tag preview: {preview.tags.error}</span> : null}
    </div>
  );
}

export function ReleaseRepairCard() {
  const [albumQuery, setAlbumQuery] = useState('');
  const [albums, setAlbums] = useState<LibraryV2AlbumListItem[]>([]);
  const [destination, setDestination] = useState<LibraryV2AlbumDetail | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<LibraryV2Track | null>(null);
  const [sourceQuery, setSourceQuery] = useState('');
  const [sources, setSources] = useState<LibrarySong[]>([]);
  const [source, setSource] = useState<LibrarySong | null>(null);
  const [preview, setPreview] = useState<SlotMovePreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<
    'albums' | 'release' | 'songs' | 'preview' | 'apply' | null
  >(null);

  const findAlbums = async () => {
    if (albumQuery.trim().length < 2) return;
    setError('');
    setBusy('albums');
    try {
      const result = await fetchLibraryV2Albums({
        q: albumQuery.trim(),
        albumSort: 'title',
        page: 1,
        monitored: 'all',
        letter: 'all',
        source: '',
        review: '',
        holiday: '',
      });
      setAlbums(result.albums);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not search releases');
    } finally {
      setBusy(null);
    }
  };

  const chooseAlbum = async (album: LibraryV2AlbumListItem) => {
    setBusy('release');
    setError('');
    setAlbums([]);
    setDestination(null);
    setSelectedSlot(null);
    setSources([]);
    setSource(null);
    setPreview(null);
    try {
      setDestination(await fetchLibraryV2Album(album.id, { resolve: true }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load that release');
    } finally {
      setBusy(null);
    }
  };

  const refreshDestination = async () => {
    if (!destination) return;
    setBusy('release');
    setError('');
    try {
      setDestination(await fetchLibraryV2Album(destination.id, { resolve: true }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not reload that release');
    } finally {
      setBusy(null);
    }
  };

  const findSources = async () => {
    if (!destination || !selectedSlot || sourceQuery.trim().length < 2) return;
    setBusy('songs');
    setError('');
    setSource(null);
    setPreview(null);
    try {
      const result = await searchSlotMoveCandidates(
        sourceQuery.trim(),
        selectedSlot.id ?? undefined,
      );
      setSources(result.filter((song) => Number(song.album_id) !== destination.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not search songs');
    } finally {
      setBusy(null);
    }
  };

  const reviewMove = async () => {
    if (!destination || !selectedSlot || !source) return;
    setBusy('preview');
    setError('');
    try {
      let targetTrackId = selectedSlot.id;
      if (targetTrackId === null) {
        // A provider tracklist can show an empty slot before the library has a
        // track row for it. Add that empty row only when the user asks to review.
        const created = await materializeLibraryV2MissingTrack(destination.id, {
          track_number: selectedSlot.track_number ?? 1,
          disc_number: selectedSlot.disc_number ?? 1,
          title: selectedSlot.title || source.title,
        });
        targetTrackId = created.track_id;
      }
      setPreview(await previewSlotMove(targetTrackId, source.track_id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not preview the move');
    } finally {
      setBusy(null);
    }
  };

  const moveTrack = async () => {
    if (!preview || !source || !selectedSlot || !destination) return;
    const confirmText = `Move “${preview.source.title}” from ${preview.source.album_title} into ${preview.target.title} on ${preview.target.album_title}? Its file and library history will move to the selected track. Tags will match the destination, and an empty source release will leave the library.`;
    const confirmed = window.showConfirmDialog
      ? await window.showConfirmDialog({
          title: 'Move song to another release',
          message: confirmText,
          confirmText: 'Move Song',
        })
      : window.confirm(confirmText);
    if (!confirmed) return;

    setBusy('apply');
    setError('');
    try {
      const result = await applySlotMove(preview.target.id, source.track_id);
      toast(
        result.organize.queued
          ? 'Song moved. Retagging and filing are queued.'
          : 'Song moved into the selected release.',
        'success',
      );
      setSelectedSlot(null);
      setSource(null);
      setSources([]);
      setPreview(null);
      setDestination(await fetchLibraryV2Album(destination.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not move the song');
    } finally {
      setBusy(null);
    }
  };

  const emptySlots = (destination?.tracks ?? []).filter((track) =>
    track.id === null || track.file_status === 'missing' || track.file_status === 'linked',
  );

  return (
    <ToolCard
      id="release-repair-card"
      icon="review"
      title="Misfiled Song Repair"
      info="Move a song from the wrong release into the empty track slot where it belongs."
    >
      <div className="release-repair-workflow">
        <label htmlFor="release-repair-album-search">Destination release</label>
        <div className="release-repair-search">
          <input
            id="release-repair-album-search"
            value={albumQuery}
            onChange={(event) => setAlbumQuery(event.target.value)}
            placeholder="Search for the release with the missing song"
          />
          <button type="button" onClick={() => void findAlbums()} disabled={busy !== null}>
            {busy === 'albums' ? 'Searching…' : 'Search'}
          </button>
        </div>
        {albums.length ? (
          <div className="release-repair-results" aria-label="Release results">
            {albums.map((album) => (
              <button type="button" key={album.id} onClick={() => void chooseAlbum(album)}>
                <strong>{album.title}</strong>
                <span>
                  {album.artist_name || 'Unknown artist'}
                  {album.year ? ` · ${album.year}` : ''}
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {busy === 'release' ? <span role="status">Loading release tracklist…</span> : null}
        {destination ? (
          <>
            <div className="release-repair-selection">
              <strong>
                Destination: {destination.title}
                {destination.primary_artist ? ` — ${destination.primary_artist.name}` : ''}
              </strong>
              <span>
                {destination.track_count} tracks · {destination.tracks_present} with files
              </span>
            </div>
            {destination.tracklist_sync?.status === 'pending' ? (
              <div className="release-repair-note" role="status">
                The release tracklist is loading. Refresh it in a moment to show the missing slot.
                <button type="button" onClick={() => void refreshDestination()} disabled={busy !== null}>
                  Refresh tracklist
                </button>
              </div>
            ) : null}
            <span className="release-repair-label">Empty track slot</span>
            {emptySlots.length ? (
              <div className="release-repair-results" aria-label="Empty track slots">
                {emptySlots.map((track, index) => (
                  <button
                    type="button"
                    key={track.id ?? `slot-${track.disc_number}-${track.track_number}-${index}`}
                    aria-pressed={selectedSlot === track}
                    onClick={() => {
                      setSelectedSlot(track);
                      setSources([]);
                      setSource(null);
                      setPreview(null);
                    }}
                  >
                    <strong>{track.title || `Untitled ${trackPosition(track)}`}</strong>
                    <span>
                      {trackPosition(track)}
                      {track.file_status === 'linked'
                        ? ' · linked from another release'
                        : ' · missing'}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="release-repair-note">
                No empty slots are loaded. Refresh the release tracklist or choose another release.
                <button
                  type="button"
                  onClick={() => void refreshDestination()}
                  disabled={busy !== null}
                >
                  Load or refresh tracklist
                </button>
              </div>
            )}
          </>
        ) : null}

        {selectedSlot ? (
          <>
            <label htmlFor="release-repair-song-search">Song currently in the wrong release</label>
            <div className="release-repair-search">
              <input
                id="release-repair-song-search"
                value={sourceQuery}
                onChange={(event) => setSourceQuery(event.target.value)}
                placeholder="Search by song title or artist"
              />
              <button
                type="button"
                onClick={() => void findSources()}
                disabled={busy !== null || sourceQuery.trim().length < 2}
              >
                {busy === 'songs' ? 'Searching…' : 'Search'}
              </button>
            </div>
            {sources.length ? (
              <div className="release-repair-results" aria-label="Songs in the library">
                {sources.map((song) => (
                  <button
                    type="button"
                    key={song.track_id}
                    aria-pressed={source?.track_id === song.track_id}
                    onClick={() => {
                      setSource(song);
                      setPreview(null);
                    }}
                  >
                    <strong>{song.title}</strong>
                    <span>
                      {song.artist_name} · {song.album_title}
                    </span>
                    <small>{song.file_path}</small>
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : null}

        {selectedSlot && source ? (
          <button
            type="button"
            className="release-repair-primary"
            onClick={() => void reviewMove()}
            disabled={busy !== null}
          >
            {busy === 'preview' ? 'Preparing preview…' : 'Review move'}
          </button>
        ) : null}
        {preview ? (
          <>
            <ReleaseRepairPreview preview={preview} />
            <button
              type="button"
              className="release-repair-primary"
              onClick={() => void moveTrack()}
              disabled={busy !== null}
            >
              {busy === 'apply' ? 'Moving…' : 'Move song'}
            </button>
          </>
        ) : null}
        {error ? (
          <span className="release-repair-error" role="alert">
            {error}
          </span>
        ) : null}
        <span className="release-repair-note">
          SoulSync moves the file and its library history onto the chosen slot. Tags are updated,
          and filing is queued when file organization is on. Reviewing an unnamed slot creates an
          empty track row; no file moves until you confirm.
        </span>
      </div>
    </ToolCard>
  );
}
