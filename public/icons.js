const paths = {
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/>',
  motion:'<path d="M3 12c2 0 2-6 4-6s2 12 5 12 2-12 5-12 2 6 4 6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H9l-6 2 1.8-5.2A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 10h8M8 14h5"/>',
  memory:
    '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0v-7"/>',
  link: '<path d="m8 15-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 10a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1M8 16l8-8"/>',
  folder: '<path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11H3Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  jarvis:
    '<path d="m12 2 8.7 5v10L12 22l-8.7-5V7Z"/><path d="m12 6 5 3v6l-5 3-5-3V9Z"/><path d="m7 9 5 3 5-3m-5 3v6"/>',
  ultron:
    '<path d="m12 2 8 4-1 10-7 6-7-6L4 6Z"/><path d="m6.5 9 4 2 .5 2-4-1zm11 0-4 2-.5 2 4-1zM9 16l3 2 3-2"/>',
  route:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M12 6h5v5m-3-3 3 3 3-3M6 12v5h5"/>',
  reverse: '<path d="m3 8 5-5 5 5-5 5zm8 8 5-5 5 5-5 5zM15 5h4v5M9 19H5v-4"/>',
  activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  settings:
    '<path d="M3 6h10m4 0h4M3 12h3m4 0h11M3 18h12m4 0h2"/><circle cx="15" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  bolt: '<path d="m14 2-11 12h8l-1 8 11-13h-8z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  diamond: '<path d="m12 2 10 10-10 10L2 12Z"/>',
  terminal: '<path d="m4 6 6 6-6 6m9-1h7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  send: '<path d="m3 10 18-7-7 18-3-8zM11 13 21 3"/>',
  paper: '<path d="M6 2h8l5 5v15H6zM14 2v6h5M9 12h7M9 16h7"/>',
  pin: '<path d="m8 3 12 6-5 1-3 6-6-3 3-6zM9 15l-4 7"/>',
  save: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  refresh:
    '<path d="M3 10a9 9 0 0 1 16-4l2 3m0-6v6h-6M21 14a9 9 0 0 1-16 4l-2-3m0 6v-6h6"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4m-6 12v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  openrouter:
    '<path d="m3 17 5-1 5-8 7-2m-4-3 5 3-3 5M9 13l5 5h6m-3-3 3 3-3 3"/>',
  venice: '<path d="m2 5 10 15L22 5m-15 0 5 8 5-8"/>',
  lutheos: '<path d="m12 2 9 5-9 15L3 7zM3 7h18m-9-5-4 5 4 15 4-15Z"/>',
  local: '<path d="m3 7 6-4 6 4-6 4zm6 4v6l6 4 6-4V9l-6-3m0 7 6-4m-6 4v8"/>',
};
export function icon(name, size = 18) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    (paths[name] || paths.diamond) +
    "</svg>"
  );
}
