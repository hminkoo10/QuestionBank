'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { PEN_COLORS } from './inkColors.js';
import './pen-color.css';

// A swatch of the current colour that opens the other colours under it. Picking one closes the
// list; so do Escape, a press outside it and tabbing away. `colors` is the palette (the pen's,
// or the highlighter's) and `label` names it.
export default function PenColorPicker({ color, onPick, disabled = false, colors = PEN_COLORS, label = '펜 색', kind = 'pen' }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);
  const listId = useId();
  const current = colors.find(([key]) => key === color) ?? colors[0];

  useLayoutEffect(() => {
    if (!open || !list.current || !root.current) return;
    const popup = list.current;
    const anchor = root.current;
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
      // An off-screen palette can widen the page and move the swatches underneath a tap.
      popup.style.maxWidth = `${Math.max(0, width - margin * 2)}px`;
      const popupLeft = Math.max(left + margin, Math.min(bounds.left, left + width - margin - popup.offsetWidth));
      popup.style.left = `${popupLeft - bounds.left}px`;
      const popupHeight = popup.offsetHeight;
      const fitsBelow = bounds.bottom + gap + popupHeight <= top + height - margin;
      const fitsAbove = bounds.top - gap - popupHeight >= top + margin;
      popup.toggleAttribute('data-above', !fitsBelow && fitsAbove);
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector('.qb-pen-color-option[aria-pressed="true"]')?.focus({ preventScroll: true });
    const outside = event => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div
    ref={root}
    className="qb-pen-color"
    data-kind={kind}
    onKeyDown={event => {
      // Handled here, so the attempt screen's Escape (back to selecting) does not also fire.
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      close();
    }}
    onBlur={event => {
      // Only a known new focus counts: a click in Safari can leave no focused element behind.
      if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
    }}
  >
    <button
      ref={trigger} type="button" className="qb-exam-button qb-exam-icon-button qb-pen-color-button"
      aria-label={`${label}: ${current[1]}`} title={label} aria-expanded={open} aria-controls={listId}
      disabled={disabled} onClick={() => setOpen(value => !value)}
    ><span className="qb-pen-swatch" style={{ '--qb-pen': current[2] }} aria-hidden="true" /></button>
    {open && <div ref={list} className="qb-pen-color-list" id={listId} role="group" aria-label={label}>
      {colors.map(([key, name, value]) => <button
        key={key} type="button" className="qb-pen-color-option" aria-label={name} title={name} aria-pressed={key === color}
        onClick={() => {
          onPick(key);
          close();
        }}
      ><span className="qb-pen-swatch" style={{ '--qb-pen': value }} aria-hidden="true" /></button>)}
    </div>}
  </div>;
}
