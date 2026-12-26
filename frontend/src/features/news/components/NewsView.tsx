import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Newspaper, RefreshCw, Search } from 'lucide-react';
import { LiveNewsItem } from '../../../types/simulator';

interface Props {
  news: LiveNewsItem[];
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onOpenInstrument?: (symbol: string) => void;
}

const CATEGORIES = ['All', 'Today', 'Metals', 'Forex', 'Energy', 'Markets'] as const;

export const NewsView: React.FC<Props> = ({
  news,
  loading = false,
  onRefresh,
  onOpenInstrument,
}) => {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const todayCount = useMemo(() => news.filter((n) => n.is_today).length, [news]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return news.filter((item) => {
      if (category === 'Today' && !item.is_today) return false;
      if (
        category !== 'All' &&
        category !== 'Today' &&
        item.category.toLowerCase() !== category.toLowerCase()
      ) {
        return false;
      }
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.summary.toLowerCase().includes(q) &&
        !(item.symbol || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [news, category, query]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#070708] text-zinc-100 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Clean Editorial Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f1f23] pb-5">
          <div>
            <div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-widest text-zinc-500 mb-1.5">
              <Newspaper size={13} />
              <span>Market Wire</span>
              {todayCount > 0 && <span className="text-emerald-400">· {todayCount} today</span>}
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">News</h1>
          </div>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#111113] hover:bg-[#1a1a1e] border border-[#26262b] text-[12.5px] font-medium text-zinc-200 transition disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing || loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Search & Pill Category Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap transition ${
                  category === cat
                    ? 'bg-white text-zinc-950'
                    : 'bg-[#111113] text-zinc-400 hover:text-white border border-[#232327]'
                }`}
              >
                {cat === 'Today' ? `Today (${todayCount})` : cat}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter headlines..."
              className="w-full rounded-full pl-9 pr-4 py-1.5 text-[12.5px] bg-[#111113] border border-[#232327] text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-500"
            />
          </div>
        </div>

        {/* Headlines List */}
        {loading && filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-zinc-500">Loading headlines...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-[20px] border border-[#232327] bg-[#111113] py-14 px-6 text-center text-sm text-zinc-400">
            No headlines match your filter.
          </div>
        ) : (
          <div className="rounded-[22px] border border-[#232327] bg-[#111113] divide-y divide-[#1f1f23] overflow-hidden">
            {filtered.map((item, idx) => (
              <article
                key={item.id || `${idx}-${item.title}`}
                className="p-5 hover:bg-white/[0.025] transition flex flex-col sm:flex-row sm:items-start justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px] text-zinc-500 flex-wrap">
                    <span className="font-mono text-zinc-600">#{idx + 1}</span>
                    <span className="font-medium text-zinc-300">{item.source}</span>
                    {item.category && <span>· {item.category}</span>}
                    {item.is_today && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-medium">
                        Today
                      </span>
                    )}
                    {item.symbol && onOpenInstrument && (
                      <button
                        type="button"
                        onClick={() => onOpenInstrument(item.symbol!)}
                        className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 text-[10px] font-mono transition"
                      >
                        {item.symbol}
                      </button>
                    )}
                  </div>
                  <h2 className="text-[15px] font-medium text-white leading-snug">{item.title}</h2>
                  {item.summary && (
                    <p className="text-[12.5px] text-zinc-400 leading-relaxed line-clamp-2">{item.summary}</p>
                  )}
                </div>

                {item.url && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="self-start shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#18181b] hover:bg-[#232327] border border-[#2b2b30] text-[11.5px] font-medium text-zinc-200 transition"
                  >
                    <span>Read</span>
                    <ArrowUpRight size={13} />
                  </a>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
