import React from 'react';
import { createPortal } from 'react-dom';
import { AudioWaveform, Check, Download, Globe, Layers, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { LyricRecord, LyricsSourceId, TrackRecord } from '../../types/music';
import { LyricDownloadFormat } from '../../utils/lyricsParser';
import { LYRICS_SOURCES } from '../../utils/onlineLyrics';
import { MenuAnchor } from './lyricsMenuUtils';

interface LyricsMenusProps {
  track: TrackRecord;
  lyric: LyricRecord | null;
  defaultLyricsSource: LyricsSourceId;
  sourceMenuAnchor: MenuAnchor | null;
  downloadMenuAnchor: MenuAnchor | null;
  moreMenuAnchor: MenuAnchor | null;
  onCloseSource: () => void;
  onCloseDownload: () => void;
  onCloseMore: () => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onDownload: (format: LyricDownloadFormat) => void;
  onOpenImport: () => void;
  onOpenSyncEditor: () => void;
  onOpenVersionsModal?: () => void;
  onOpenAudioCheck?: () => void;
  onRemoveLyrics: (trackId: string) => void;
}

const DOWNLOAD_FORMATS: Array<{ fmt: LyricDownloadFormat; label: string; saveLabel: string }> = [
  { fmt: 'lrc', label: 'LRC', saveLabel: 'Save LRC' },
  { fmt: 'ttml', label: 'TTML', saveLabel: 'Save TTML' },
  { fmt: 'yaml', label: 'YAML', saveLabel: 'Save YAML' },
  { fmt: 'srt', label: 'SRT', saveLabel: 'Save SRT' },
  { fmt: 'txt', label: 'TXT', saveLabel: 'Save TXT' },
];

export const LyricsMenus: React.FC<LyricsMenusProps> = ({
  track,
  lyric,
  defaultLyricsSource,
  sourceMenuAnchor,
  downloadMenuAnchor,
  moreMenuAnchor,
  onCloseSource,
  onCloseDownload,
  onCloseMore,
  onFetchOnlineLyrics,
  onDownload,
  onOpenImport,
  onOpenSyncEditor,
  onOpenVersionsModal,
  onOpenAudioCheck,
  onRemoveLyrics,
}) => {
  if (typeof document === 'undefined') return null;

  return (
    <>
      {sourceMenuAnchor &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[10000]" onClick={onCloseSource} aria-hidden="true" />
            <div
              role="menu"
              style={{
                top: sourceMenuAnchor.top,
                left: sourceMenuAnchor.left,
                transform: sourceMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[10001] max-h-[72dvh] w-[200px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              {LYRICS_SOURCES.map((src) => {
                const isDefault = src.id === defaultLyricsSource;
                const isCurrentLyricSource = lyric?.sourceId === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onCloseSource();
                      onFetchOnlineLyrics(track, {
                        preferredSource: src.id,
                        sourceOnly: true,
                      });
                    }}
                    className="flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                  >
                    <span className="truncate">
                      {src.label}
                      {isDefault && <span className="ml-1 text-[10px] text-ev-accent">· Default</span>}
                    </span>
                    {isCurrentLyricSource && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-ev-accent" />
                    )}
                  </button>
                );
              })}
              <div className="my-1 border-t border-ev-border" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseSource();
                  onFetchOnlineLyrics(track, {
                    preferredSource: defaultLyricsSource,
                    sourceOnly: false,
                  });
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-accent transition-colors hover:bg-ev-hover"
              >
                <span>Auto</span>
                <Globe className="h-3.5 w-3.5" />
              </button>
              {onOpenVersionsModal && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseSource();
                    onOpenVersionsModal();
                  }}
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                >
                  <span>All Versions</span>
                  <Layers className="h-3.5 w-3.5 text-ev-accent" />
                </button>
              )}
            </div>
          </>,
          document.body
        )}

      {downloadMenuAnchor &&
        lyric &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[10000]" onClick={onCloseDownload} aria-hidden="true" />
            <div
              role="menu"
              style={{
                top: downloadMenuAnchor.top,
                left: downloadMenuAnchor.left,
                transform: downloadMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[10001] max-h-[68dvh] w-[140px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              {DOWNLOAD_FORMATS.map((opt) => (
                <button
                  key={opt.fmt}
                  type="button"
                  role="menuitem"
                  onClick={() => onDownload(opt.fmt)}
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  <span>{opt.label}</span>
                  <Download className="h-3.5 w-3.5 text-ev-accent" />
                </button>
              ))}
            </div>
          </>,
          document.body
        )}

      {moreMenuAnchor &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[10000]" onClick={onCloseMore} aria-hidden="true" />
            <div
              role="menu"
              style={{
                top: moreMenuAnchor.top,
                left: moreMenuAnchor.left,
                transform: moreMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[10001] max-h-[68dvh] w-[168px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseMore();
                  onOpenImport();
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <Upload className="h-3.5 w-3.5 text-ev-accent" />
                <span>Import</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCloseMore();
                  onOpenSyncEditor();
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-ev-accent" />
                <span>Edit</span>
              </button>
              {onOpenVersionsModal && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMore();
                    onOpenVersionsModal();
                  }}
                  className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  <Layers className="h-3.5 w-3.5 text-ev-accent" />
                  <span>All Versions</span>
                </button>
              )}
              {onOpenAudioCheck && lyric && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMore();
                    onOpenAudioCheck();
                  }}
                  className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  <AudioWaveform className="h-3.5 w-3.5 text-ev-accent" />
                  <span>Check Audio Sync</span>
                </button>
              )}
              {lyric && (
                <>
                  <div className="my-1 border-t border-ev-border" />
                  {DOWNLOAD_FORMATS.map((opt) => (
                    <button
                      key={opt.fmt}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onCloseMore();
                        onDownload(opt.fmt);
                      }}
                      className="flex min-h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Download className="h-3.5 w-3.5 text-ev-accent" />
                      <span>{opt.saveLabel}</span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-ev-border" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onCloseMore();
                      onRemoveLyrics(track.id);
                    }}
                    className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-red-400 hover:bg-red-500/12"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </>
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
};
