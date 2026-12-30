/**
 * Shared platform capability helpers for Safari/iOS/iPadOS audio quirks.
 */

export function isIOSOrIPadOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh in userAgent with touch points > 1
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

/**
 * Web Audio MediaElementSource reroutes HTMLAudioElement output through an AudioContext,
 * which Safari/iOS/iPadOS suspends when backgrounded or locked.
 */
export function isWebAudioEqSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (isIOSOrIPadOS()) return false;
  return Boolean(
    window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  );
}

/**
 * iOS/iPadOS treats HTMLMediaElement.volume as read-only (always 1.0),
 * so software volume fades (crossfade / sleep fade-out) cannot take effect there.
 */
export function isSoftwareVolumeFadeSupported(): boolean {
  return !isIOSOrIPadOS();
}
