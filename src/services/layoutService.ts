export interface SectionBoxLayout {
  marginTop: number; // 0..160 px
  marginRight: number; // 0..160 px
  marginBottom: number; // 0..160 px
  marginLeft: number; // 0..160 px
  heightPx?: number; // optional explicit min-height (140..1400 px)
}

export interface WorkspaceFrameMargins {
  top: number; // 0..160 px
  right: number; // 0..280 px
  bottom: number; // 0..160 px
  left: number; // 0..280 px
}

export const DEFAULT_SECTION_LAYOUT: SectionBoxLayout = {
  marginTop: 0,
  marginRight: 0,
  marginBottom: 0,
  marginLeft: 0,
};

export const DEFAULT_WORKSPACE_MARGINS: WorkspaceFrameMargins = {
  top: 20,
  right: 20,
  bottom: 24,
  left: 20,
};

const SECTION_STORAGE_KEY = 'telepulse_section_layouts_v1';
const SPLIT_STORAGE_KEY = 'telepulse_split_ratios_v1';
const WORKSPACE_MARGINS_KEY = 'telepulse_workspace_margins_v1';

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function loadAllSectionLayouts(): Record<string, SectionBoxLayout> {
  try {
    const raw = localStorage.getItem(SECTION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, SectionBoxLayout> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') {
        const entry = v as Partial<SectionBoxLayout>;
        result[k] = {
          marginTop: clamp(entry.marginTop, 0, 160, 0),
          marginRight: clamp(entry.marginRight, 0, 160, 0),
          marginBottom: clamp(entry.marginBottom, 0, 160, 0),
          marginLeft: clamp(entry.marginLeft, 0, 160, 0),
          ...(entry.heightPx !== undefined
            ? { heightPx: clamp(entry.heightPx, 140, 1400, 320) }
            : {}),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function getSectionLayout(id: string): SectionBoxLayout {
  const all = loadAllSectionLayouts();
  return all[id] || { ...DEFAULT_SECTION_LAYOUT };
}

export function saveSectionLayout(id: string, layout: SectionBoxLayout): void {
  try {
    const all = loadAllSectionLayouts();
    all[id] = {
      marginTop: clamp(layout.marginTop, 0, 160, 0),
      marginRight: clamp(layout.marginRight, 0, 160, 0),
      marginBottom: clamp(layout.marginBottom, 0, 160, 0),
      marginLeft: clamp(layout.marginLeft, 0, 160, 0),
      ...(layout.heightPx !== undefined
        ? { heightPx: clamp(layout.heightPx, 140, 1400, 320) }
        : {}),
    };
    localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent('telepluse:layout-updated', { detail: { id, layout: all[id] } }));
  } catch {}
}

export function resetSectionLayout(id: string): void {
  try {
    const all = loadAllSectionLayouts();
    delete all[id];
    localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent('telepluse:layout-updated', { detail: { id, layout: null } }));
  } catch {}
}

export function resetAllSectionLayouts(prefix?: string): void {
  try {
    if (!prefix) {
      localStorage.removeItem(SECTION_STORAGE_KEY);
    } else {
      const all = loadAllSectionLayouts();
      for (const k of Object.keys(all)) {
        if (k.startsWith(prefix)) delete all[k];
      }
      localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(all));
    }
    window.dispatchEvent(new CustomEvent('telepluse:layout-reset', { detail: { prefix } }));
  } catch {}
}

export function getSplitRatio(id: string, fallback = 58): number {
  try {
    const raw = localStorage.getItem(SPLIT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return clamp(parsed?.[id], 25, 78, fallback);
  } catch {
    return fallback;
  }
}

export function saveSplitRatio(id: string, pct: number): void {
  try {
    const raw = localStorage.getItem(SPLIT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[id] = clamp(pct, 25, 78, 58);
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify(parsed));
  } catch {}
}

export function getWorkspaceMargins(): WorkspaceFrameMargins {
  try {
    const raw = localStorage.getItem(WORKSPACE_MARGINS_KEY);
    if (!raw) return { ...DEFAULT_WORKSPACE_MARGINS };
    const parsed = JSON.parse(raw);
    return {
      top: clamp(parsed?.top, 0, 160, DEFAULT_WORKSPACE_MARGINS.top),
      right: clamp(parsed?.right, 0, 280, DEFAULT_WORKSPACE_MARGINS.right),
      bottom: clamp(parsed?.bottom, 0, 160, DEFAULT_WORKSPACE_MARGINS.bottom),
      left: clamp(parsed?.left, 0, 280, DEFAULT_WORKSPACE_MARGINS.left),
    };
  } catch {
    return { ...DEFAULT_WORKSPACE_MARGINS };
  }
}

export function saveWorkspaceMargins(margins: WorkspaceFrameMargins): void {
  try {
    localStorage.setItem(
      WORKSPACE_MARGINS_KEY,
      JSON.stringify({
        top: clamp(margins.top, 0, 160, DEFAULT_WORKSPACE_MARGINS.top),
        right: clamp(margins.right, 0, 280, DEFAULT_WORKSPACE_MARGINS.right),
        bottom: clamp(margins.bottom, 0, 160, DEFAULT_WORKSPACE_MARGINS.bottom),
        left: clamp(margins.left, 0, 280, DEFAULT_WORKSPACE_MARGINS.left),
      })
    );
  } catch {}
}
