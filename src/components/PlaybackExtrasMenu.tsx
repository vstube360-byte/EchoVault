import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { AudioLines, Gauge, Moon, Waves, X } from 'lucide-react';
import {
  CrossfadeSeconds,
  EQ_PRESETS,
  EqPresetId,
  formatSleepCountdown,
  PlaybackSpeed,
  SleepTimerMode,
} from '../hooks/usePlaybackExtras';
import { isSoftwareVolumeFadeSupported, isWebAudioEqSupported } from '../utils/platform';

interface PlaybackExtrasMenuProps {
  crossfadeSec: CrossfadeSeconds;
  onChangeCrossfade: (val: CrossfadeSeconds) => void;
  playbackSpeed: PlaybackSpeed;
  onChangeSpeed: (val: PlaybackSpeed) => void;
  eqPreset: EqPresetId;
  onChangeEq: (preset: EqPresetId) => void;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  onChangeSleep: (mode: SleepTimerMode) => void;
  onClose: () => void;
}

const SPEED_OPTIONS: PlaybackSpeed[] = [0.5, 0.75, 1, 1.15, 1.25, 1.5, 2];
const CROSSFADE_OPTIONS: CrossfadeSeconds[] = [0, 2, 4, 6];
const SLEEP_OPTIONS: Array<{ value: SleepTimerMode; label: string }> = [
  { value: null, label: 'Off' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
  { value: 45, label: '45m' },
  { value: 60, label: '60m' },
  { value: 'end-of-track', label: 'End of Song' },
];

export const PlaybackExtrasMenu: React.FC<PlaybackExtrasMenuProps> = ({
  crossfadeSec,
  onChangeCrossfade,
  playbackSpeed,
  onChangeSpeed,
  eqPreset,
  onChangeEq,
  sleepMode,
  sleepRemainingSec,
  onChangeSleep,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const eqSupported = isWebAudioEqSupported();
  const volumeFadeSupported = isSoftwareVolumeFadeSupported();

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
      className="fixed inset-0 z-[9998] flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="playback-extras-title"
    >
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 14, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 420, damping: 36 }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-ev-border bg-ev-surface text-ev-text shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-ev-border px-5 py-4">
          <div>
            <h2
              id="playback-extras-title"
              className="font-display text-base font-semibold text-ev-text"
            >
              Playback Controls
            </h2>
            <p className="mt-0.5 text-xs text-ev-muted">
              Sleep timer, crossfade, playback speed, and EQ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
            aria-label="Close playback controls"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ev-scroll space-y-6 overflow-y-auto px-5 py-5">
          {/* Sleep Timer */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ev-text">
                <Moon className="h-4 w-4 text-ev-accent" />
                <span>Sleep Timer</span>
              </div>
              {sleepMode === 'end-of-track' ? (
                <span className="font-mono-tabular text-xs font-medium text-ev-accent">
                  Pauses at end
                </span>
              ) : typeof sleepRemainingSec === 'number' ? (
                <span className="font-mono-tabular text-xs font-medium text-ev-accent">
                  {formatSleepCountdown(sleepRemainingSec)} left
                </span>
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {SLEEP_OPTIONS.map((opt) => {
                const active = sleepMode === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => onChangeSleep(opt.value)}
                    className={`min-h-[40px] rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-ev-accent/50 bg-ev-accent/15 text-ev-accent'
                        : 'border-ev-border bg-ev-elevated text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Playback Speed */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ev-text">
                <Gauge className="h-4 w-4 text-ev-accent" />
                <span>Playback Speed</span>
              </div>
              <span className="font-mono-tabular text-xs text-ev-muted">
                {playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}×`}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {SPEED_OPTIONS.map((speed) => {
                const active = playbackSpeed === speed;
                return (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => onChangeSpeed(speed)}
                    className={`min-h-[40px] rounded-xl border px-2 py-2 font-mono-tabular text-xs font-medium transition-colors ${
                      active
                        ? 'border-ev-accent/50 bg-ev-accent/15 text-ev-accent'
                        : 'border-ev-border bg-ev-elevated text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                    }`}
                  >
                    {speed}×
                  </button>
                );
              })}
            </div>
          </section>

          {/* Smooth Edge Fade */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ev-text">
                <Waves className="h-4 w-4 text-ev-accent" />
                <span>Smooth Fade</span>
              </div>
              <span className="font-mono-tabular text-xs text-ev-muted">
                {!volumeFadeSupported
                  ? 'Unavailable on iOS'
                  : crossfadeSec === 0
                    ? 'Off'
                    : `${crossfadeSec}s edge fade`}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {CROSSFADE_OPTIONS.map((sec) => {
                const active = crossfadeSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    disabled={!volumeFadeSupported}
                    onClick={() => onChangeCrossfade(sec)}
                    className={`min-h-[40px] rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? 'border-ev-accent/50 bg-ev-accent/15 text-ev-accent'
                        : 'border-ev-border bg-ev-elevated text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                    }`}
                  >
                    {sec === 0 ? 'Off' : `${sec}s`}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] leading-snug text-ev-muted">
              {volumeFadeSupported
                ? 'Single-track fade-in and fade-out at track edges.'
                : 'Software volume fades are unavailable on iOS/iPadOS because Safari locks media volume.'}
            </p>
          </section>

          {/* EQ Presets */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ev-text">
                <AudioLines className="h-4 w-4 text-ev-accent" />
                <span>Equalizer</span>
              </div>
              <span className="text-xs text-ev-muted">
                {!eqSupported
                  ? 'Bypassed on iOS'
                  : EQ_PRESETS.find((p) => p.id === eqPreset)?.label ?? 'Flat'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {EQ_PRESETS.map((preset) => {
                const active = eqSupported ? eqPreset === preset.id : preset.id === 'flat';
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!eqSupported && preset.id !== 'flat'}
                    onClick={() => onChangeEq(preset.id)}
                    className={`min-h-[40px] rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? 'border-ev-accent/50 bg-ev-accent/15 text-ev-accent'
                        : 'border-ev-border bg-ev-elevated text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            {!eqSupported && (
              <p className="text-[11px] leading-snug text-ev-muted">
                Unavailable on iOS/iPadOS to keep background and lock-screen playback active.
              </p>
            )}
          </section>
        </div>

        <div className="flex justify-end border-t border-ev-border bg-ev-sidebar px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-xl bg-ev-accent px-5 text-xs font-semibold text-ev-on-accent hover:opacity-90"
          >
            Done
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
