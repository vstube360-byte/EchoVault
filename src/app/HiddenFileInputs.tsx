import React from 'react';
import { TrackRecord } from '../types/music';
import { AUDIO_ACCEPT, ZIP_ACCEPT } from './constants';

interface HiddenFileInputsProps {
  audioInputRef: React.RefObject<HTMLInputElement | null>;
  batchLyricInputRef: React.RefObject<HTMLInputElement | null>;
  singleLyricInputRef: React.RefObject<HTMLInputElement | null>;
  likedSongsInputRef: React.RefObject<HTMLInputElement | null>;
  zipInputRef: React.RefObject<HTMLInputElement | null>;
  pendingLyricTrackRef: React.MutableRefObject<TrackRecord | null>;
  onImportAudioFiles: (files: FileList) => void;
  onBatchImportLyricFiles: (files: FileList) => void;
  onImportSingleLyricFile: (file: File, trackId: string) => void;
  onImportSpotifyFile: (file: File) => void;
  onImportZipFile: (file: File) => void;
}

export function HiddenFileInputs({
  audioInputRef,
  batchLyricInputRef,
  singleLyricInputRef,
  likedSongsInputRef,
  zipInputRef,
  pendingLyricTrackRef,
  onImportAudioFiles,
  onBatchImportLyricFiles,
  onImportSingleLyricFile,
  onImportSpotifyFile,
  onImportZipFile,
}: HiddenFileInputsProps) {
  return (
    <>
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept={AUDIO_ACCEPT}
        onChange={(e) => {
          if (e.target.files) onImportAudioFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import audio files"
      />
      <input
        ref={batchLyricInputRef}
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files) onBatchImportLyricFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import lyric files (.lrc, .ttml, .yrc, .srt, .yaml, .yml, .txt, .xml)"
      />
      <input
        ref={singleLyricInputRef}
        type="file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const target = pendingLyricTrackRef.current;
          if (f && target) onImportSingleLyricFile(f, target.id);
          pendingLyricTrackRef.current = null;
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Attach lyric file (.lrc, .ttml, .yrc, .srt, .yaml, .yml, .txt, .xml)"
      />
      <input
        ref={likedSongsInputRef}
        type="file"
        accept=".csv,.json,.txt"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onImportSpotifyFile(f);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import liked songs file"
      />
      <input
        ref={zipInputRef}
        type="file"
        accept={ZIP_ACCEPT}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onImportZipFile(f);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import songs and lyrics ZIP backup"
      />
    </>
  );
}
