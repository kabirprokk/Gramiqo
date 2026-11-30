/* Gramiqo v3.4.1 — icons.js
   Crisp inline SVG icon set (CSP-safe, zero network requests). */
window.GramiqoIcons = (() => {
  "use strict";

  const PATHS = {
    download:
      '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    music:
      '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    video:
      '<rect x="2" y="5" width="15" height="14" rx="2.5"/><path d="m17 10 5-3v10l-5-3z"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    check:
      '<path d="M20 6 9 17l-5-5"/>',
    x:
      '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    search:
      '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
    play:
      '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
    film:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 3v18"/><path d="M17 3v18"/><path d="M3 9h4"/><path d="M3 15h4"/><path d="M17 9h4"/><path d="M17 15h4"/>',
    user:
      '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    hash:
      '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="M16 3l-2 18"/>',
    external:
      '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    clock:
      '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert:
      '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  };

  function svg(name, size) {
    const inner = PATHS[name] || "";
    const s = Math.max(10, Math.min(48, Number(size) || 16));
    return (
      '<svg class="gq-svg" width="' +
      s +
      '" height="' +
      s +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      inner +
      "</svg>"
    );
  }

  function mark(size) {
    const s = Math.max(12, Math.min(64, Number(size) || 20));
    return (
      '<svg class="gq-mark" width="' +
      s +
      '" height="' +
      s +
      '" viewBox="0 0 128 128" fill="none" aria-hidden="true">' +
      '<rect width="128" height="128" rx="30" fill="#111110"/>' +
      '<path d="M84 36.5C78.2 31.8 70.9 29 63 29C44.2 29 29 44.2 29 63C29 81.8 44.2 97 63 97C81.8 97 97 81.8 97 63V61H65" stroke="#F7F6F2" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="94" cy="36" r="10.5" fill="#FF4D1C"/>' +
      "</svg>"
    );
  }

  return { svg, mark };
})();
