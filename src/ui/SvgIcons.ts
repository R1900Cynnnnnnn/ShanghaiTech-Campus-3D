export type SvgIconName =
  | 'sun'
  | 'moon'
  | 'bell'
  | 'audio-on'
  | 'audio-off'
  | 'map'
  | 'avatar'
  | 'settings'
  | 'interact'
  | 'strike'
  | 'sprint'
  | 'jump'
  | 'building'
  | 'book'
  | 'food'
  | 'gate'
  | 'tree'
  | 'door'
  | 'desk'
  | 'meal'
  | 'plaque'
  | 'npc'
  | 'seat'
  | 'notice'
  | 'close'
  | 'teleport'
  | 'time-cycle'
  | 'dusk'
  | 'chime'
  | 'gpu'
  | 'filter-all';

const ICON_PATHS: Record<SvgIconName, string> = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5Z"/>',
  dusk: '<path d="M3 16h18M5 20h14M12 4v3M6.34 7.34l2.12 2.12M17.66 7.34l-2.12 2.12M7 16a5 5 0 0 1 10 0"/>',
  'time-cycle':
    '<path d="M4 15h16M7 15a5 5 0 0 1 8.5-3.5M12 5v2M5.8 8.2l1.4 1.4"/><path d="M19.5 12.5a3.5 3.5 0 0 1-3.2 4.9A3.5 3.5 0 0 1 13 14a3 3 0 0 0 3.2-3 3.5 3.5 0 0 1 3.3 1.5Z"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  chime:
    '<path d="M7 9a5 5 0 0 1 10 0c0 4.5 2 5.5 2 5.5H5s2-1 2-5.5Z"/><path d="M10 18a2 2 0 0 0 4 0"/><path d="M3 6.5a9 9 0 0 1 2.2-3M21 6.5a9 9 0 0 0-2.2-3"/>',
  'audio-on':
    '<path d="M11 5L6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
  'audio-off':
    '<path d="M11 5L6 9H3v6h3l5 4V5Z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6Z"/><path d="M9 4v14M15 6v14"/>',
  avatar: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  interact:
    '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 8h6M9 12h4.5M9 16h6M9 8v8"/>',
  strike:
    '<path d="M12 3v5M5 8l3.5 3.5M19 8l-3.5 3.5"/><circle cx="12" cy="15" r="4"/>',
  sprint: '<path d="M4 17h9l5-5-5-5H9l3 5-8 5Z"/>',
  jump: '<path d="M12 17V6M7 11l5-5 5 5M5 20h14"/>',
  building:
    '<path d="M4 21h16M6 21V6l6-3 6 3v15M9.5 10h1.5M13 10h1.5M9.5 14h1.5M13 14h1.5M11 21v-3.5h2V21"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 1 2.5 2V5.5Z"/>',
  food: '<path d="M7 3v7a3 3 0 0 0 6 0V3M10 3v18M17 3v9M15 3h4v5a2 2 0 0 1-4 0V3ZM17 12v9"/>',
  gate: '<path d="M4 20V8M20 20V12M4 11l16-4M8 20v-4M16 20v-4M2 20h20"/>',
  tree: '<path d="M12 21v-6M7 15h10l-5-11-5 11ZM8.5 11h7"/>',
  door: '<path d="M6 21V4h12v17M4 21h16"/><circle cx="15" cy="12.5" r="1"/>',
  desk: '<path d="M3 10h18M5 10v9M19 10v9M7 14h10"/>',
  meal: '<circle cx="12" cy="13" r="6"/><path d="M8 5h8M12 13v0"/>',
  plaque: '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M12 16v5M8 21h8M8 9h8M8 12h5"/>',
  npc: '<circle cx="12" cy="7.5" r="3"/><path d="M6 19c0-3 2.7-5 6-5s6 2 6 5"/><path d="M17.5 7.5h3M19 6v3"/>',
  seat: '<path d="M6 14V6h3v8h6l2 5M6 14v5M15 14H6"/>',
  notice: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 8h6M9 12h6M9 16h3.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  teleport: '<path d="M5 12h12M13 7l5 5-5 5M19 5v14"/>',
  gpu: '<rect x="6" y="6" width="12" height="12" rx="1"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  'filter-all':
    '<rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5"/>',
};

const KNOWN_ICON_KEYS = new Set<string>(Object.keys(ICON_PATHS));

export function resolveIconName(key: string | undefined): SvgIconName {
  if (key && KNOWN_ICON_KEYS.has(key)) {
    return key as SvgIconName;
  }
  return 'plaque';
}

export function renderSvgIcon(
  key: SvgIconName | string,
  size = 18,
  className = ''
): string {
  const name = resolveIconName(key);
  const paths = ICON_PATHS[name];
  const cls = className ? ` class="ui-svg-icon ${className}"` : ' class="ui-svg-icon"';
  return `<svg${cls} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${paths}</svg>`;
}
