'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { PEN_COLORS } from './inkColors.js';
import { isTap } from './touchInk.js';
import './pen-color.css';

// A swatch of the current colour that opens the other colours under it. Picking one closes the
// list; so do Escape, a press outside it and tabbing away. `colors` is the palette (the pen's,
// or the highlighter's) and `label` names it.
export default function PenColorPicker({ color, onPick, disabled = false, colors = PEN_COLORS, label = '펜 색', kind = 'pen' }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);
  const keyboardOpen = useRef(false);
  const press = useRef(null);
  const rejectedTap = useRef(false);
  const dismissAfterTap = useRef(null);
  const listId = useId();
  const current = colors.find(([key]) => key === color) ?? colors[0];

  useLayoutEffect(() => {
    if (!open || !list.current || !root.current) return;
    const popup = list.current;
    const anchor = root.current;
    // Keep the swatches above sticky toolbars and the drawing surface, including in fullscreen.
    const topLayer = typeof popup.showPopover === 'function';
    if (topLayer) {
      popup.setAttribute('data-top-layer', '');
      popup.showPopover();
    }
    const viewport = window.visualViewport;
    function place() {
      const margin = 8;
      const gap = 6;
      const {clientWidth, clientHeight} = document.documentElement;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = Math.min(clientWidth, viewport?.width ?? clientWidth);
      const height = Math.min(clientHeight, viewport?.height ?? clientHeight);
      const bounds = anchor.getBoundingClientRect();
      popup.style.maxWidth = `${Math.max(0, width - 2 * margin)}px`;
      popup.style.maxHeight = `${Math.max(0, height - 2 * margin)}px`;
      const popupLeft = Math.max(left + margin, Math.min(bounds.left, left + width - margin - popup.offsetWidth));
      const popupHeight = popup.offsetHeight;
      const below = bounds.bottom + gap;
      const above = bounds.top - gap - popupHeight;
      const bottom = top + height - margin - popupHeight;
      const preferredTop = below > bottom && above >= top + margin ? above : below;
      const popupTop = Math.max(top + margin, Math.min(preferredTop, bottom));
      popup.style.left = `${topLayer ? popupLeft : popupLeft - bounds.left}px`;
      popup.style.top = `${topLayer ? popupTop : popupTop - bounds.top}px`;
    }
    place();
    if (keyboardOpen.current) popup.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      if (topLayer && popup.matches(':popover-open')) popup.hidePopover();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = event => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.clearTimeout(dismissAfterTap.current);
      dismissAfterTap.current = null;
      press.current = null;
      rejectedTap.current = false;
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function close(restoreFocus) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }

  function startTap(event) {
    rejectedTap.current = false;
    if (!['touch', 'pen'].includes(event.pointerType) || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    press.current = {id: event.pointerId, button: event.currentTarget, x: event.clientX, y: event.clientY, at: performance.now(), travel: 0};
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
  }

  function moveTap(event) {
    const tap = press.current;
    if (tap?.id === event.pointerId) tap.travel = Math.max(tap.travel, Math.hypot(event.clientX - tap.x, event.clientY - tap.y));
  }

  function endTap(event, key) {
    const tap = press.current;
    if (tap?.id !== event.pointerId) return;
    press.current = null;
    if (dismissAfterTap.current !== null) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    rejectedTap.current = tap.button !== event.currentTarget || !tap.button.contains(hit) || !isTap(tap, event);
    if (rejectedTap.current) return;
    onPick(key);
    // Safari can omit the click after a Pencil tap. If it does send one, let it land on the
    // still-mounted swatch rather than the answer or drawing surface behind it.
    dismissAfterTap.current = window.setTimeout(() => close(false), 150);
  }

  function cancelTap(event) {
    if (press.current?.id !== event.pointerId) return;
    press.current = null;
    rejectedTap.current = true;
  }

  return <div
    ref={root}
    className="qb-pen-color"
    data-kind={kind}
    onKeyDown={event => {
      // Handled here, so the attempt screen's Escape (back to selecting) does not also fire.
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      close(true);
    }}
    onBlur={event => {
      // Only a known new focus counts: a click in Safari can leave no focused element behind.
      if (!press.current && dismissAfterTap.current === null && event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
    }}
  >
    <button
      ref={trigger} type="button" className="qb-exam-button qb-exam-icon-button qb-pen-color-button"
      aria-label={`${label}: ${current[1]}`} title={label} aria-expanded={open} aria-controls={listId}
      disabled={disabled} onClick={event => {
        keyboardOpen.current = event.detail === 0;
        setOpen(value => !value);
      }}
    ><span className="qb-pen-swatch" style={{ '--qb-pen': current[2] }} aria-hidden="true" /></button>
    {open && <div ref={list} popover="manual" className="qb-pen-color-list" id={listId} role="group" aria-label={label}>
      {colors.map(([key, name, value]) => <button
        key={key} type="button" className="qb-pen-color-option" aria-label={name} title={name} aria-pressed={key === color}
        onPointerDown={startTap}
        onPointerMove={moveTap}
        onPointerUp={event => endTap(event, key)}
        onPointerCancel={cancelTap}
        onLostPointerCapture={cancelTap}
        onClick={event => {
          if (event.detail && rejectedTap.current) return;
          const pickedOnTap = dismissAfterTap.current !== null;
          if (!pickedOnTap) onPick(key);
          close(!pickedOnTap);
        }}
      ><span className="qb-pen-swatch" style={{ '--qb-pen': value }} aria-hidden="true" /></button>)}
    </div>}
  </div>;
}
