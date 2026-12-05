/**
 * Tooltip — cursor-anchored word gloss.
 *
 * The v1 tooltip anchored to the word span's bottom-left in #content's
 * coordinate space while being positioned inside #reader-area — a
 * coordinate-space mismatch that displaced it by the content margin, and
 * nothing tracked mousemove, so it never followed the pointer.
 *
 * v2: the tooltip element lives in a position:fixed layer outside the
 * scroll container; position is computed from the cursor's clientX/clientY
 * (horizontally centered beneath the pointer, clamped to the viewport with
 * edge flipping). Pure position math is exported for node --test.
 */

/** Tooltip chrome: border + padding on each side, in px. */
const TOOLTIP_MAX_WIDTH = 260;
const TOOLTIP_OFFSET_Y = 14; // gap beneath the cursor
const VIEWPORT_MARGIN = 8;

/**
 * Compute fixed-layer coordinates for the tooltip.
 * Pure — cursor coords in, clamped fixed coords out.
 * @param {{x: number, y: number}} cursor — clientX/clientY
 * @param {{width: number, height: number}} viewport — innerWidth/innerHeight
 * @param {{width: number, height: number}} tooltip — measured tooltip size
 * @returns {{left: number, top: number, placement: 'below'|'above'}}
 */
export function tooltipPosition({ x, y }, { width: vw, height: vh }, { width: tw, height: th }) {
  const w = Math.min(tw, TOOLTIP_MAX_WIDTH);
  // Center beneath the pointer, clamped to the viewport.
  let left = x - w / 2;
  if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN;
  if (left + w > vw - VIEWPORT_MARGIN) left = vw - VIEWPORT_MARGIN - w;

  let top = y + TOOLTIP_OFFSET_Y;
  let placement = 'below';
  // Flip above the cursor when it would overflow the bottom edge.
  if (top + th > vh - VIEWPORT_MARGIN) {
    top = y - th - TOOLTIP_OFFSET_Y;
    placement = 'above';
  }
  if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN;

  return { left: Math.round(left), top: Math.round(top), placement };
}

/**
 * Wire the tooltip element to mouse tracking over word spans.
 * The element must be a direct child of <body> (position:fixed layer).
 * @param {HTMLElement} tooltipEl
 * @param {(span: HTMLElement) => void} onShow — called with the hovered span
 * @param {() => void} onHide
 */
export function attachTooltip(tooltipEl, onShow, onHide) {
  let currentSpan = null;

  function track(e) {
    const span = e.target.closest?.('.word');
    if (span && span !== currentSpan) {
      currentSpan = span;
      onShow(span);
    } else if (span) {
      // Same word — keep following the cursor without re-triggering lookup.
      move(e.clientX, e.clientY);
    }
  }

  function move(clientX, clientY) {
    const rect = tooltipEl.getBoundingClientRect();
    const { left, top } = tooltipPosition(
      { x: clientX, y: clientY },
      { width: window.innerWidth, height: window.innerHeight },
      { width: rect.width || TOOLTIP_MAX_WIDTH, height: rect.height || 30 },
    );
    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  }

  function hide() {
    currentSpan = null;
    onHide();
  }

  document.addEventListener('mousemove', (e) => {
    const span = e.target.closest?.('.word');
    if (!span) {
      if (currentSpan) hide();
      return;
    }
    track(e);
    move(e.clientX, e.clientY);
  });

  // Hide on scroll, blur, Escape — never linger over the wrong word.
  window.addEventListener('scroll', hide, true); // capture: catches column scrolls
  window.addEventListener('blur', hide);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });

  return {
    move,
    hide,
    get currentSpan() { return currentSpan; },
  };
}
