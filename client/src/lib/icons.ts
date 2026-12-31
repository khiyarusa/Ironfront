const paths: Record<string, string> = {
  factory: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20V11l5 2.4V11l5 2.4V7h5v13H3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M6 17h3M12 17h3M18 10v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  port: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17h16l-2 3H6l-2-3zM12 17V6l5 5M12 9L7 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  refinery: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V9l5 3V9l5 3V5h4v15H5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 17h2M14 17h2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  airbase: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 14l18-5-6 9-3-3-3 3 1-4H3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 20h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  airdefense: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  recruitment: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 20c.6-4 3.4-6 7-6s6.4 2 7 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  infrastructure: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18L16 6M8 18l10-10M6 20h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  fortification: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 2.6v5.6c0 4.4-2.9 7.8-7 9.8-4.1-2-7-5.4-7-9.8V5.6L12 3z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 8v6M9.5 10.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  farm: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M12 11c-3 .2-5-1.4-5.3-4.2 3-.2 5 1.5 5.3 4.2zm0 5c3 .2 5-1.4 5.3-4.2-3-.2-5 1.5-5.3 4.2zm0-5c2.4-1 3.6-2.7 3.6-5.3-2.4.7-3.4 2.4-3.6 5.3z" fill="currentColor" opacity=".8"/></svg>',
  infantry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  armor: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="10" width="15" height="6" rx="2" fill="currentColor"/><path d="M7 10V7h8l2 3M5 16v2M16 16v2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  artillery: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="16" r="3" fill="currentColor"/><path d="M10 14l7-6M15 8l3 2M5 20h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  air: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13l18-7-5 14-4-5-5 3 1-4-5-1z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  navy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15h16l-2 4H6l-2-4z" fill="currentColor"/><path d="M12 15V5l5 6h-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  missile: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c2.4 2.4 3.4 5.4 3.4 9.4V17h-6.8v-4.6C8.6 8.4 9.6 5.4 12 3z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.6 17l-2.4 3M15.4 17l2.4 3M10.2 20h3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};
export function iconSvg(name: string): string {
  return paths[name] || paths.infantry;
}
