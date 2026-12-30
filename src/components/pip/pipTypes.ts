export interface WebkitHTMLVideoElement extends HTMLVideoElement {
  webkitPresentationMode?: 'inline' | 'picture-in-picture' | 'fullscreen';
  webkitSupportsPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => boolean;
  webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
}

export interface DocumentPictureInPictureApi {
  window: Window | null;
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }) => Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

export type SystemPipMode = 'none' | 'document' | 'video';

export interface SystemPipLyricsHandle {
  togglePip: () => Promise<boolean>;
  openPip: () => Promise<boolean>;
  closePip: () => void;
}

export function copyStylesToDocument(targetDoc: Document) {
  // Mirror theme attribute and CSS variables
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme) {
    targetDoc.documentElement.setAttribute('data-theme', theme);
  }
  targetDoc.documentElement.style.cssText = document.documentElement.style.cssText;

  // Copy all linked stylesheets and inline style tags so Tailwind & custom lyric CSS match 1:1
  const nodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
  nodes.forEach((node) => {
    try {
      targetDoc.head.appendChild(node.cloneNode(true));
    } catch {
      // Ignore individual cross-origin clone issues
    }
  });

  // Ensure crisp dark full-bleed canvas inside the OS floating window
  targetDoc.body.style.margin = '0';
  targetDoc.body.style.padding = '0';
  targetDoc.body.style.overflow = 'hidden';
  targetDoc.body.style.background = '#090A0D';
  targetDoc.body.style.color = '#FFFFFF';
  targetDoc.body.style.height = '100vh';
  targetDoc.body.style.width = '100vw';
}

export function waitForVideoMetadata(video: HTMLVideoElement, timeoutMs = 1500): Promise<void> {
  if (video.readyState >= 1) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', done);
      video.removeEventListener('canplay', done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    video.addEventListener('loadedmetadata', done, { once: true });
    video.addEventListener('canplay', done, { once: true });
  });
}
