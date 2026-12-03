'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { PEN_COLORS, penColorName, penColorValue } from './inkColors.js';
import './pen-color.css';

// A swatch of the current pen colour that opens the other colours under it. Picking one closes
// the list; so do Escape, a press outside it and tabbing away.
export default function PenColorPicker({ color, onPick, disabled = false }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const listId = useId();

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
      aria-label={`펜 색: ${penColorName(color)}`} title="펜 색" aria-expanded={open} aria-controls={listId}
      disabled={disabled} onClick={() => setOpen(value => !value)}
    ><span className="qb-pen-swatch" style={{ '--qb-pen': penColorValue(color) }} aria-hidden="true" /></button>
    {open && <div className="qb-pen-color-list" id={listId} role="group" aria-label="펜 색">
      {PEN_COLORS.map(([key, name, value]) => <button
        key={key} type="button" className="qb-pen-color-option" aria-label={name} title={name} aria-pressed={key === color}
        onClick={() => {
          onPick(key);
          close();
        }}
      ><span className="qb-pen-swatch" style={{ '--qb-pen': value }} aria-hidden="true" /></button>)}
    </div>}
  </div>;
}
