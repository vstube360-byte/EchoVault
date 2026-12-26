import React from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Play, Shuffle } from 'lucide-react';
import { TrackRecord } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { ArtworkTile } from '../ArtworkTile';
import { AlbumGroup } from './libraryTypes';

interface AlbumsViewProps {
  albums: AlbumGroup[];
  selectedAlbum: string | null;
  onSelectAlbum: (albumName: string | null) => void;
  onPlayCollection: (queue: TrackRecord[], shuffle?: boolean) => void;
  renderTrackList: (list: TrackRecord[]) => React.ReactNode;
}

export const AlbumsView: React.FC<AlbumsViewProps> = ({
  albums,
  selectedAlbum,
  onSelectAlbum,
  onPlayCollection,
  renderTrackList,
}) => {
  if (selectedAlbum) {
    const albumData = albums.find((a) => a.name === selectedAlbum);
    if (albumData) {
      const totalDur = albumData.tracks.reduce((sum, t) => sum + t.duration, 0);
      return (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => onSelectAlbum(null)}
            className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-ev-muted hover:text-ev-text"
          >
            <ArrowLeft className="h-4 w-4" />
            All Albums
          </button>

          <div
            className="relative overflow-hidden rounded-2xl border border-ev-border p-6 sm:p-8"
            style={{
              backgroundImage: `linear-gradient(135deg, ${albumData.dominantColor}2A 0%, var(--ev-surface) 68%)`,
            }}
          >
            <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
              <ArtworkTile
                src={albumData.artworkUrl}
                alt={albumData.name}
                dominantColor={albumData.dominantColor}
                iconSize="lg"
                className="h-44 w-44 shrink-0 rounded-2xl shadow-2xl sm:h-52 sm:w-52"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ev-accent">Album</p>
                <h2 className="font-display mt-1 text-3xl font-bold tracking-tight text-ev-text text-balance sm:text-4xl">
                  {albumData.name}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ev-muted">
                  <span className="font-medium text-ev-text">{albumData.artist}</span>
                  {albumData.year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{albumData.year}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {albumData.tracks.length} {albumData.tracks.length === 1 ? 'track' : 'tracks'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{formatTime(totalDur)}</span>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onPlayCollection(albumData.tracks, false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Play Album
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlayCollection(albumData.tracks, true)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-5 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover whitespace-nowrap"
                  >
                    <Shuffle className="h-4 w-4 text-ev-accent" />
                    Shuffle
                  </button>
                </div>
              </div>
            </div>
          </div>

          {renderTrackList(albumData.tracks)}
        </div>
      );
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
            Albums
          </h1>
          <p className="mt-1 text-sm text-ev-muted tabular-nums">
            {albums.length} offline {albums.length === 1 ? 'album' : 'albums'}
          </p>
        </div>
      </div>

      {albums.length === 0 ? (
        renderTrackList([])
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {albums.map((album, idx) => (
            <motion.button
              key={album.name}
              type="button"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.24,
                delay: Math.min(idx, 12) * 0.025,
                ease: [0.22, 1, 0.36, 1],
              }}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectAlbum(album.name)}
              className="group flex flex-col rounded-2xl border border-ev-border bg-ev-surface p-3.5 text-left transition-colors hover:border-ev-accent/25 hover:bg-ev-elevated hover:shadow-lg"
            >
              <div className="relative aspect-square w-full overflow-hidden rounded-xl">
                <ArtworkTile
                  src={album.artworkUrl}
                  alt={album.name}
                  title={album.name}
                  dominantColor={album.dominantColor}
                  iconSize="lg"
                  className="h-full w-full group-hover:scale-[1.03] transition-transform duration-300"
                />
              </div>
              <div className="mt-3 min-w-0">
                <div className="truncate font-display text-base font-semibold text-ev-text">
                  {album.name}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ev-muted">
                  <span className="truncate">{album.artist}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 tabular-nums">{album.tracks.length}</span>
                </div>
              </div>
            </motion.button>
          ))}
        </div>
      )}
    </div>
  );
};
