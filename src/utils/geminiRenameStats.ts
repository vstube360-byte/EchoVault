export interface GeminiRenameEntry {
  trackId?: string;
  originalTitle: string;
  originalArtist: string;
  finalTitle: string;
  finalArtist: string;
  renamed: boolean;
  source: 'upload' | 'manual';
  timestamp: number;
}

export interface GeminiRenameStats {
  renamedCount: number;
  unchangedCount: number;
  lastUpdatedAt: number | null;
  entries: GeminiRenameEntry[];
}

export interface GeminiRenameBreakdown {
  total: number;
  renamedCount: number;
  unchangedCount: number;
  renamedPct: number;
  unchangedPct: number;
}

const STORAGE_KEY = 'echovault_gemini_rename_stats_v1';
const MAX_RECENT_ENTRIES = 60;

const listeners = new Set<() => void>();

function emptyStats(): GeminiRenameStats {
  return {
    renamedCount: 0,
    unchangedCount: 0,
    lastUpdatedAt: null,
    entries: [],
  };
}

function notifyListeners(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore listener errors
    }
  });
}

export function getGeminiRenameStats(): GeminiRenameStats {
  try {
    if (typeof localStorage === 'undefined') return emptyStats();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyStats();
    const parsed = JSON.parse(raw) as Partial<GeminiRenameStats> | null;
    if (!parsed || typeof parsed !== 'object') return emptyStats();

    const renamedCount =
      typeof parsed.renamedCount === 'number' && Number.isFinite(parsed.renamedCount)
        ? Math.max(0, Math.floor(parsed.renamedCount))
        : 0;
    const unchangedCount =
      typeof parsed.unchangedCount === 'number' && Number.isFinite(parsed.unchangedCount)
        ? Math.max(0, Math.floor(parsed.unchangedCount))
        : 0;
    const lastUpdatedAt =
      typeof parsed.lastUpdatedAt === 'number' && Number.isFinite(parsed.lastUpdatedAt)
        ? parsed.lastUpdatedAt
        : null;
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries.filter(
          (e): e is GeminiRenameEntry =>
            Boolean(e) &&
            typeof e === 'object' &&
            typeof e.originalTitle === 'string' &&
            typeof e.finalTitle === 'string' &&
            typeof e.renamed === 'boolean'
        )
      : [];

    return {
      renamedCount,
      unchangedCount,
      lastUpdatedAt,
      entries: entries.slice(0, MAX_RECENT_ENTRIES),
    };
  } catch {
    return emptyStats();
  }
}

function saveStats(next: GeminiRenameStats): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore private mode / quota limits
  }
  notifyListeners();
}

export interface RecordGeminiRenameInput {
  trackId?: string;
  originalTitle: string;
  originalArtist: string;
  finalTitle: string;
  finalArtist: string;
  renamed: boolean;
  usedGemini: boolean;
  source: 'upload' | 'manual';
}

/**
 * Updates stored Gemini rename totals and recent history.
 * Strictly ignores offline fallback results (`usedGemini === false`).
 */
export function recordGeminiRenameBatch(items: RecordGeminiRenameInput[]): GeminiRenameStats {
  const geminiItems = items.filter((item) => item.usedGemini);
  const current = getGeminiRenameStats();
  if (geminiItems.length === 0) return current;

  const now = Date.now();
  let renamedCount = current.renamedCount;
  let unchangedCount = current.unchangedCount;
  const newEntries: GeminiRenameEntry[] = [];

  for (const item of geminiItems) {
    if (item.renamed) renamedCount += 1;
    else unchangedCount += 1;

    newEntries.push({
      ...(item.trackId ? { trackId: item.trackId } : {}),
      originalTitle: item.originalTitle,
      originalArtist: item.originalArtist,
      finalTitle: item.finalTitle,
      finalArtist: item.finalArtist,
      renamed: item.renamed,
      source: item.source,
      timestamp: now,
    });
  }

  // Keep latest decision per trackId while preserving chronological order.
  const seenKeys = new Set<string>();
  const combined: GeminiRenameEntry[] = [];
  for (const entry of [...newEntries.reverse(), ...current.entries]) {
    const key = entry.trackId || `${entry.originalTitle}::${entry.originalArtist}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    combined.push(entry);
    if (combined.length >= MAX_RECENT_ENTRIES) break;
  }

  const next: GeminiRenameStats = {
    renamedCount,
    unchangedCount,
    lastUpdatedAt: now,
    entries: combined,
  };
  saveStats(next);
  return next;
}

export function clearGeminiRenameStats(): GeminiRenameStats {
  const cleared = emptyStats();
  saveStats(cleared);
  return cleared;
}

export function subscribeGeminiRenameStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function computeRenameBreakdown(stats: GeminiRenameStats): GeminiRenameBreakdown {
  const renamedCount = Math.max(0, stats.renamedCount);
  const unchangedCount = Math.max(0, stats.unchangedCount);
  const total = renamedCount + unchangedCount;
  if (total === 0) {
    return {
      total: 0,
      renamedCount: 0,
      unchangedCount: 0,
      renamedPct: 0,
      unchangedPct: 0,
    };
  }
  const renamedPct = Math.round((renamedCount / total) * 100);
  return {
    total,
    renamedCount,
    unchangedCount,
    renamedPct,
    unchangedPct: Math.max(0, 100 - renamedPct),
  };
}
