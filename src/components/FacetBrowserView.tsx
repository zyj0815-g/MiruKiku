import { Building2, Mic, Tag } from 'lucide-react';
import { useMemo } from 'react';
import type { FacetItem } from '../types';

interface FacetBrowserViewProps {
  facetType: 'cv' | 'circle' | 'tag';
  items: FacetItem[];
  search: string;
  onSelect: (name: string) => void;
}

export function FacetBrowserView({
  facetType,
  items,
  search,
  onSelect,
}: FacetBrowserViewProps) {
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, search]);

  const meta =
    facetType === 'cv'
      ? { title: '声优 (CV) 索引', icon: <Mic size={18} />, empty: '尚未索引到声优信息，扫描并获取 DLsite 资料后将自动归类。' }
      : facetType === 'circle'
        ? { title: '社团 / 制作方索引', icon: <Building2 size={18} />, empty: '暂无社团信息，可在作品元数据中手动编辑或获取 DLsite 资料。' }
        : { title: '标签分类索引', icon: <Tag size={18} />, empty: '暂无标签信息，可通过获取 DLsite 资料或手动添加自定义标签。' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {filtered.length === 0 ? (
        <div className="empty-state">
          {meta.icon}
          <h3>暂无匹配条目</h3>
          <p>{meta.empty}</p>
        </div>
      ) : (
        <div className="facet-grid">
          {filtered.map((item) => (
            <button
              key={item.name}
              type="button"
              className="facet-card"
              onClick={() => onSelect(item.name)}
            >
              <span className="facet-name">{item.name}</span>
              <span className="facet-count">{item.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
