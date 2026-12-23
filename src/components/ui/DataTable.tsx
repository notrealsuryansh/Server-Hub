import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Skeleton } from './Primitives';

export interface Column<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  width?: string;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  data,
  columns,
  rowKey,
  onRowClick,
  selectedKey,
  emptyState,
  loading = false,
}: {
  data: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  emptyState?: React.ReactNode;
  loading?: boolean;
}) {
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const sortedData = useMemo(() => {
    if (!sortCol) return data;
    const col = columns.find((c) => c.key === sortCol);
    if (!col || !col.sortValue) return data;
    const getter = col.sortValue;
    return [...data].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      return sortDir === 'asc'
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
  }, [data, columns, sortCol, sortDir]);

  const handleSort = (col: Column<T>) => {
    if (!col.sortable || !col.sortValue) return;
    if (sortCol === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col.key);
      setSortDir('desc');
    }
  };

  if (!loading && data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-surface overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border-subtle bg-elevated/65">
              {columns.map((col) => {
                const isSorted = sortCol === col.key;
                return (
                  <th
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={`px-3.5 py-2.5 text-[12px] font-medium text-secondary whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {col.sortable && col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => handleSort(col)}
                        className={`apple-btn inline-flex items-center gap-1 px-1.5 py-0.5 -mx-1.5 rounded-md hover:bg-hover/70 hover:text-primary cursor-pointer ${
                          col.align === 'right' ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="w-3.5 h-3.5 text-accent" />
                          ) : (
                            <ArrowDown className="w-3.5 h-3.5 text-accent" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3.5 h-3.5 text-muted opacity-60" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {loading
              ? Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} style={{ height: 'var(--row-height)' }}>
                    {columns.map((col, colIdx) => {
                      const widthClass =
                        colIdx === 0
                          ? idx % 2 === 0
                            ? 'w-4/5'
                            : 'w-3/5'
                          : col.align === 'right'
                          ? 'w-12 ml-auto'
                          : colIdx % 2 === 0
                          ? 'w-1/2'
                          : 'w-2/3';
                      return (
                        <td key={col.key} className="px-3.5 py-2">
                          <Skeleton className={`h-3.5 ${widthClass}`} />
                        </td>
                      );
                    })}
                  </tr>
                ))
              : sortedData.map((row) => {
                  const key = rowKey(row);
                  const selected = selectedKey === key;
                  return (
                    <tr
                      key={key}
                      style={{ height: 'var(--row-height)' }}
                      className={`transition-colors ${
                        selected
                          ? 'bg-accent/10'
                          : 'hover:bg-hover/65'
                      }`}
                    >
                      {columns.map((col, colIdx) => (
                        <td
                          key={col.key}
                          className={`px-3.5 py-2 text-[13px] text-primary ${
                            col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                          }`}
                        >
                          {onRowClick && colIdx === 0 ? (
                            <button
                              type="button"
                              onClick={() => onRowClick(row)}
                              className="w-full text-left cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
                            >
                              {col.render(row)}
                            </button>
                          ) : (
                            col.render(row)
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
