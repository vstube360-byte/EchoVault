import { NavSection, RepeatMode } from '../types/music';
import { SidebarTab } from '../components/Sidebar';

export const AUDIO_ACCEPT = '.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm,audio/*';
export const ZIP_ACCEPT = '.zip,application/zip,application/x-zip-compressed';

export const SESSION_STORAGE_KEY = 'echovault_session_v1';
export const COMBINE_CIRCLE_LYRICS_STORAGE_KEY = 'echovault_combine_circle_lyrics_v1';

export interface SavedSession {
  queueIds: string[];
  currentTrackId: string | null;
  currentTime: number;
  wasPlaying: boolean;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  activeSection: NavSection;
  sidebarOpen?: boolean;
  sidebarTab?: SidebarTab;
  rightSidebarOpen?: boolean;
  rightSidebarTab?: 'art' | 'queue';
  inspectorOpen?: boolean;
  inspectorMode?: 'queue';
}

export interface PendingZipSave {
  blob: Blob;
  fileName: string;
  exportedTracks: number;
  exportedLyrics: number;
}

export interface ToastMessage {
  id?: number;
  text: string;
  tone?: 'info' | 'error';
  action?: { label: string; onAction: () => void };
}

export function readSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if ((parsed.activeSection as string) === 'favorites') {
      parsed.activeSection = 'songs';
    }
    return parsed;
  } catch {
    return null;
  }
}
