(() => {
  // Lists every box on screen that really scrolls, with the thickness of its scroll bars (0 = none drawn).
  // Slim themed bar = 8 (or 12 inside main); the plain default bar is about 15.
  const rows = [];
  document.querySelectorAll('*').forEach((e) => {
    const cs = getComputedStyle(e);
    const sx = /auto|scroll/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1;
    const sy = /auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1;
    if (!sx && !sy) return;
    const h = Math.round(e.offsetHeight - e.clientHeight - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth));
    const w = Math.round(e.offsetWidth - e.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth));
    const name = e.tagName.toLowerCase() + '.' + String(e.className).trim().split(/\s+/).slice(0, 3).join('.');
    rows.push(`${name} hbar=${sx ? h : '-'} vbar=${sy ? w : '-'}`);
  });
  return rows.join(' | ') || 'no scrolling boxes found';
})()
