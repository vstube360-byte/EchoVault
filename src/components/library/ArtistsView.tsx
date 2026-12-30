import React from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Play } from 'lucide-react';
import { TrackRecord } from '../../types/music';
import { ArtworkTile } from '../ArtworkTile';
import { ArtistGroup } from './libraryTypes';

interface ArtistsViewProps {
  artists: ArtistGroup[];
  selectedArtist: string | null;
  onSelectArtist: (artistName: string | null) => void;
  onPlayCollection: (queue: TrackRecord[], shuffle?: boolean) => void;
  renderTrackList: (list: TrackRecord[]) => React.ReactNode;
}

export const ArtistsView: React.FC<ArtistsViewProps> = ({
  artists,
  selectedArtist,
  onSelectArtist,
  onPlayCollection,
  renderTrackList,
}) => {
  if (selectedArtist) {
    const artistData = artists.find((a) => a.name === selectedArtist);
    if (artistData) {
      return (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => onSelectArtist(null)}
            className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-ev-muted hover:text-ev-text"
          >
            <ArrowLeft className="h-4 w-4" />
            All Artists
          </button>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-ev-border bg-ev-surface p-6">
            <div className="flex items-center gap-5">
              <ArtworkTile
                src={artistData.artworkUrl}
                alt={artistData.name}
                dominantColor={artistData.dominantColor}
                iconSize="md"
                className="h-20 w-20 shrink-0 rounded-full"
              />
              <div>
                <p className="text-xs font-medium text-ev-accent">Artist</p>
                <h2 className="font-display text-2xl font-bold text-ev-text sm:text-3xl">
                  {artistData.name}
                </h2>
                <p className="mt-1 text-sm text-ev-muted tabular-nums">
                  {artistData.tracks.length} {artistData.tracks.length === 1 ? 'song' : 'songs'} ·{' '}
                  {artistData.albums.size} {artistData.albums.size === 1 ? 'album' : 'albums'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onPlayCollection(artistData.tracks, false)}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
            >
              <Play className="h-4 w-4 fill-current" />
              Play All
            </button>
          </div>

          {renderTrackList(artistData.tracks)}
        </div>
      );
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
          Artists
        </h1>
        <p className="mt-1 text-sm text-ev-muted tabular-nums">
          {artists.length} offline {artists.length === 1 ? 'artist' : 'artists'}
        </p>
      </div>

      {artists.length === 0 ? (
        renderTrackList([])
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {artists.map((artist, idx) => (
            <motion.button
              key={artist.name}
              type="button"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.22,
                delay: Math.min(idx, 12) * 0.025,
                ease: [0.22, 1, 0.36, 1],
              }}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.985 }}
              onClick={() => onSelectArtist(artist.name)}
              className="flex items-center gap-4 rounded-2xl border border-ev-border bg-ev-surface p-4 text-left transition-colors hover:border-ev-accent/25 hover:bg-ev-elevated hover:shadow-md"
            >
              <ArtworkTile
                src={artist.artworkUrl}
                alt={artist.name}
                dominantColor={artist.dominantColor}
                iconSize="md"
                className="h-16 w-16 shrink-0 rounded-full"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-base font-semibold text-ev-text">
                  {artist.name}
                </div>
                <div className="mt-1 text-xs text-ev-muted tabular-nums">
                  {artist.tracks.length} {artist.tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
                  {artist.albums.size} {artist.albums.size === 1 ? 'album' : 'albums'}
                </div>
              </div>
            </motion.button>
          ))}
        </div>
      )}
    </div>
  );
};
