import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, RotateCcw, Wand2 } from 'lucide-react';
import {
  clearGeminiRenameStats,
  computeRenameBreakdown,
  GeminiRenameStats,
  getGeminiRenameStats,
  subscribeGeminiRenameStats,
} from '../../utils/geminiRenameStats';

type HistoryFilter = 'all' | 'renamed' | 'kept';

export const GeminiRenameStatsSection: React.FC = () => {
  const [stats, setStats] = useState<GeminiRenameStats>(() => getGeminiRenameStats());
  const [showHistory, setShowHistory] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>('all');

  useEffect(() => {
    setStats(getGeminiRenameStats());
    return subscribeGeminiRenameStats(() => {
      setStats(getGeminiRenameStats());
    });
  }, []);

  const breakdown = useMemo(() => computeRenameBreakdown(stats), [stats]);

  const filteredEntries = useMemo(() => {
    if (filter === 'renamed') return stats.entries.filter((e) => e.renamed);
    if (filter === 'kept') return stats.entries.filter((e) => !e.renamed);
    return stats.entries;
  }, [stats.entries, filter]);

  return (
    <section aria-labelledby="settings-gemini-rename-heading" className="space-y-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Wand2 className="h-4 w-4 text-ev-accent" />
          <h3
            id="settings-gemini-rename-heading"
            className="font-display text-base font-semibold text-ev-text"
          >
            Gemini Auto-Rename
          </h3>
        </div>
        {breakdown.total > 0 && (
          <button
            type="button"
            onClick={() => {
              clearGeminiRenameStats();
              setShowHistory(false);
              setFilter('all');
            }}
            className="flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            title="Reset Gemini rename counters"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>

      <div className="rounded-2xl border border-ev-border bg-ev-elevated/55 p-4 space-y-4">
        {breakdown.total === 0 ? (
          <p className="text-xs leading-relaxed text-ev-muted">
            No Gemini rename results yet. When you upload songs or tap <span className="font-medium text-ev-text">Auto Rename</span> in Edit Song Info, this chart will show how many titles Gemini cleaned up versus kept unchanged.
          </p>
        ) : (
          <>
            {/* Summary numbers */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-ev-accent/30 bg-ev-accent/10 px-3 py-2.5">
                <div className="text-[11px] font-medium text-ev-accent">Renamed</div>
                <div className="font-mono-tabular mt-0.5 text-xl font-bold text-ev-text">
                  {breakdown.renamedCount}
                </div>
                <div className="font-mono-tabular text-[11px] text-ev-muted">
                  {breakdown.renamedPct}%
                </div>
              </div>

              <div className="rounded-xl border border-ev-border bg-ev-surface/80 px-3 py-2.5">
                <div className="text-[11px] font-medium text-ev-muted">Kept Original</div>
                <div className="font-mono-tabular mt-0.5 text-xl font-bold text-ev-text">
                  {breakdown.unchangedCount}
                </div>
                <div className="font-mono-tabular text-[11px] text-ev-muted">
                  {breakdown.unchangedPct}%
                </div>
              </div>

              <div className="rounded-xl border border-ev-border bg-ev-surface/55 px-3 py-2.5">
                <div className="text-[11px] font-medium text-ev-muted">Checked</div>
                <div className="font-mono-tabular mt-0.5 text-xl font-bold text-ev-text">
                  {breakdown.total}
                </div>
                <div className="text-[11px] text-ev-muted">
                  {breakdown.total === 1 ? 'song' : 'songs'}
                </div>
              </div>
            </div>

            {/* Visual stacked comparison bar */}
            <div className="space-y-2">
              <div
                className="flex h-3 w-full overflow-hidden rounded-full bg-ev-bg/80 ring-1 ring-ev-border"
                role="img"
                aria-label={`${breakdown.renamedCount} renamed (${breakdown.renamedPct}%), ${breakdown.unchangedCount} kept original (${breakdown.unchangedPct}%)`}
              >
                {breakdown.renamedCount > 0 && (
                  <div
                    className="h-full bg-ev-accent transition-all duration-300"
                    style={{ width: `${breakdown.renamedPct}%` }}
                  />
                )}
                {breakdown.unchangedCount > 0 && (
                  <div
                    className="h-full bg-ev-muted/45 transition-all duration-300"
                    style={{ width: `${breakdown.unchangedPct}%` }}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ev-muted">
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-ev-accent" aria-hidden="true" />
                    <span>Renamed ({breakdown.renamedCount})</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-ev-muted/45" aria-hidden="true" />
                    <span>Kept original ({breakdown.unchangedCount})</span>
                  </span>
                </div>
                {stats.lastUpdatedAt && (
                  <span>
                    Updated {new Date(stats.lastUpdatedAt).toLocaleDateString()}
                  </span>
                )}
              </div>
            </div>

            {/* Expandable recent songs breakdown */}
            {stats.entries.length > 0 && (
              <div className="border-t border-ev-border/70 pt-3">
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-ev-text hover:text-ev-accent transition-colors"
                >
                  <span>Recent decisions ({stats.entries.length})</span>
                  {showHistory ? (
                    <ChevronUp className="h-4 w-4 text-ev-muted" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-ev-muted" />
                  )}
                </button>

                {showHistory && (
                  <div className="mt-3 space-y-2.5">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `All (${stats.entries.length})` },
                          {
                            id: 'renamed',
                            label: `Renamed (${stats.entries.filter((e) => e.renamed).length})`,
                          },
                          {
                            id: 'kept',
                            label: `Kept (${stats.entries.filter((e) => !e.renamed).length})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFilter(tab.id)}
                          className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            filter === tab.id
                              ? 'bg-ev-accent/20 text-ev-accent ring-1 ring-ev-accent/35'
                              : 'bg-ev-surface text-ev-muted hover:text-ev-text'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {filteredEntries.length === 0 ? (
                      <p className="py-3 text-center text-xs text-ev-muted">
                        No songs in this filter yet.
                      </p>
                    ) : (
                      <ul className="ev-scroll max-h-52 space-y-1.5 overflow-y-auto pr-1">
                        {filteredEntries.map((entry, idx) => (
                          <li
                            key={`${entry.trackId || entry.originalTitle}_${idx}`}
                            className="flex items-start justify-between gap-2.5 rounded-xl border border-ev-border/70 bg-ev-surface/75 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              {entry.renamed ? (
                                <div className="space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5 text-ev-muted">
                                    <span className="truncate line-through">
                                      {entry.originalTitle}
                                    </span>
                                    <ArrowRight className="h-3 w-3 shrink-0 text-ev-accent" />
                                    <span className="truncate font-semibold text-ev-text">
                                      {entry.finalTitle}
                                    </span>
                                  </div>
                                  <div className="truncate text-[11px] text-ev-muted">
                                    {entry.originalArtist !== entry.finalArtist
                                      ? `${entry.originalArtist} → ${entry.finalArtist}`
                                      : entry.finalArtist}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="truncate font-medium text-ev-text">
                                    {entry.finalTitle}
                                  </div>
                                  <div className="truncate text-[11px] text-ev-muted">
                                    {entry.finalArtist}
                                  </div>
                                </div>
                              )}
                            </div>

                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                entry.renamed
                                  ? 'bg-ev-accent/15 text-ev-accent'
                                  : 'bg-ev-elevated text-ev-muted'
                              }`}
                            >
                              {!entry.renamed && <CheckCircle2 className="h-2.5 w-2.5" />}
                              {entry.renamed ? 'Renamed' : 'Kept'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
