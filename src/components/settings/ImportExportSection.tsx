import React from 'react';
import {
  Archive,
  FileText,
  FolderArchive,
  Loader2,
  Upload,
} from 'lucide-react';

interface ImportExportSectionProps {
  libraryTrackCount: number;
  zipBusyLabel: string | null;
  onClose: () => void;
  onTriggerImportAudio: () => void;
  onTriggerImportLyrics: () => void;
  onExportAllZip: () => void;
  onTriggerImportZip: () => void;
}

export const ImportExportSection: React.FC<ImportExportSectionProps> = ({
  libraryTrackCount,
  zipBusyLabel,
  onClose,
  onTriggerImportAudio,
  onTriggerImportLyrics,
  onExportAllZip,
  onTriggerImportZip,
}) => (
  <section aria-labelledby="settings-imports-heading">
    <h3 id="settings-imports-heading" className="font-display text-base font-semibold text-ev-text">
      Library &amp; Imports
    </h3>
    <p className="mt-1 text-xs text-ev-muted">
      Add local audio, batch lyric files, or export and restore full ZIP backups.
    </p>

    <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <button
        type="button"
        onClick={() => {
          onClose();
          onTriggerImportAudio();
        }}
        className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover"
      >
        <Upload className="h-4 w-4 shrink-0 text-ev-accent" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-ev-text">Import Music</div>
          <div className="text-xs text-ev-muted truncate">MP3, WAV, M4A, OGG, FLAC</div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onTriggerImportLyrics();
        }}
        className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover"
      >
        <FileText className="h-4 w-4 shrink-0 text-ev-accent" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-ev-text">Import Lyrics</div>
          <div className="text-xs text-ev-muted truncate">Batch .lrc, .ttml, .yaml, .srt, .txt</div>
        </div>
      </button>

      <button
        type="button"
        onClick={onExportAllZip}
        disabled={Boolean(zipBusyLabel) || libraryTrackCount === 0}
        className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45"
      >
        {zipBusyLabel ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />
        ) : (
          <Archive className="h-4 w-4 shrink-0 text-ev-accent" />
        )}
        <div className="min-w-0">
          <div className="text-sm font-medium text-ev-text">
            {zipBusyLabel ? 'Working on ZIP...' : 'Download All (.zip)'}
          </div>
          <div className="text-xs text-ev-muted truncate">
            {zipBusyLabel || 'Export all songs & synced lyrics'}
          </div>
        </div>
      </button>

      <button
        type="button"
        disabled={Boolean(zipBusyLabel)}
        onClick={() => {
          onClose();
          onTriggerImportZip();
        }}
        className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45"
      >
        <FolderArchive className="h-4 w-4 shrink-0 text-ev-accent" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-ev-text">Import Backup (.zip)</div>
          <div className="text-xs text-ev-muted truncate">Restore songs &amp; lyrics archive</div>
        </div>
      </button>
    </div>
  </section>
);
