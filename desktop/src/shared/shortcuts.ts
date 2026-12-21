export function editorShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.metaKey) return;
  const target = event.target as HTMLElement | null;
  if (target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], [role="dialog"]')) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey) {
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
    if (key === 'y' && !event.shiftKey) return 'redo';
    return;
  }
  if (event.shiftKey) return;
  if (event.code === 'Space' && !target?.closest?.('button, [role="button"], a[href]')) return 'play';
  switch (key) {
    case 'arrowleft': return 'previous';
    case 'arrowright': return 'next';
    case 'i': return 'in';
    case 'o': return 'out';
    case 'c': return 'cut';
    case 'l': return 'playCut';
    case 'escape': return 'escape';
  }
}
