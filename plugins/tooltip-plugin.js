// One floating tooltip avoids clipping inside scrollable panels and tab bars.
export default function TooltipPlugin(Shadow) {
  let tooltip, active, timer;
  const hide = () => {
    clearTimeout(timer);
    if (active) {
      const ids = (active.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== 'workspace-tooltip');
      if (ids.length) active.setAttribute('aria-describedby', ids.join(' '));
      else active.removeAttribute('aria-describedby');
    }
    active = null;
    if (tooltip) tooltip.hidden = true;
  };
  const position = () => {
    if (!active?.isConnected || !active.getClientRects().length) { hide(); return; }
    const rect = active.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(rect.left + (rect.width - box.width) / 2, innerWidth - box.width - 8))}px`;
    tooltip.style.top = `${rect.bottom + box.height + 16 <= innerHeight ? rect.bottom + 8 : Math.max(8, rect.top - box.height - 8)}px`;
  };
  const show = el => {
    hide();
    if (!el.isConnected || !el.dataset.tooltip) return;
    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.id = 'workspace-tooltip';
      tooltip.className = 'workspace-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      document.body.append(tooltip);
    }
    active = el;
    tooltip.textContent = el.dataset.tooltip;
    tooltip.hidden = false;
    const ids = new Set((el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    ids.add(tooltip.id);
    el.setAttribute('aria-describedby', [...ids].join(' '));
    position();
  };
  const target = event => event.target.closest?.('[data-tooltip]');
  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    const el = target(event);
    if (!el || el.contains(event.relatedTarget) || el === active) return;
    hide();
    timer = setTimeout(() => show(el), 350);
  });
  document.addEventListener('pointerout', event => {
    const el = target(event);
    if (el && !el.contains(event.relatedTarget) && document.activeElement !== el) hide();
  });
  document.addEventListener('focusin', event => { const el = target(event); if (el) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
  document.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);
  new MutationObserver(() => { if (active && (!active.isConnected || !active.getClientRects().length)) hide(); })
    .observe(document.documentElement, { childList: true, subtree: true });

  Shadow.directive('s-tooltip', ({ el, expression, execute }) => {
    const text = execute(expression);
    el.dataset.tooltip = typeof text === 'string' ? text : '';
    el.removeAttribute('title'); // Avoid a second native tooltip.
    if (el === active) {
      if (!text) hide();
      else { tooltip.textContent = text; position(); }
    }
  });
}
