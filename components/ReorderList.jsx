"use client";

import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {ChevronDown, ChevronUp, GripVertical} from "lucide-react";
import "./reorder-list.css";

const moved = (list, from, to) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};
const reducedMotion = () => document.documentElement.dataset.motion === "reduce" ||
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// 순서 바꾸기: a teacher puts a class's exams or materials in order, and saves it. An item moves by
// dragging its handle (mouse, finger or pen), with the arrow buttons, or with the arrow keys (Home
// and End too) on its handle. `items` are {id, title, detail?, tag?, icon?}; onSave(ids) saves the
// order, or throws an error whose message is shown.
export default function ReorderList({items, noun, onSave, onCancel}) {
  const [order, setOrder] = useState(items);
  const [dragging, setDragging] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const list = useRef(null);
  const drag = useRef(null);
  const tops = useRef(new Map());
  const focusAfter = useRef(null);
  const changed = order.some((item, index) => item.id !== items[index]?.id);

  // The rows that make way slide to their new places; the dragged one follows the pointer.
  useLayoutEffect(() => {
    const rows = [...(list.current?.children ?? [])];
    const animate = !reducedMotion();
    follow();
    for (const row of rows) {
      const before = tops.current.get(row.dataset.id);
      const delta = before === undefined ? 0 : before - row.offsetTop;
      if (animate && delta && row.dataset.id !== dragging) {
        row.style.transition = "none";
        row.style.transform = `translateY(${delta}px)`;
        requestAnimationFrame(() => {
          row.style.transition = "transform .18s ease";
          row.style.transform = "";
        });
      }
      tops.current.set(row.dataset.id, row.offsetTop);
    }
    if (focusAfter.current) {
      list.current?.querySelector(`[data-id="${focusAfter.current}"] .qb-reorder-handle`)?.focus();
      focusAfter.current = null;
    }
  }, [order, dragging]);

  function move(from, to, {focus = false} = {}) {
    if (to < 0 || to >= order.length || from === to) return;
    const item = order[from];
    setOrder(moved(order, from, to));
    setError("");
    setAnnouncement(`${item.title}: ${to + 1}번째로 옮겼어요.`);
    if (focus) focusAfter.current = item.id;
  }

  // Dragging: the item takes the place of the rows whose middle the pointer has passed, and the
  // page scrolls when the pointer nears the top or bottom of the window. The dragged row stays
  // under the pointer where it was picked up.
  function follow() {
    const current = drag.current;
    const row = current && list.current?.querySelector(`[data-id="${current.id}"]`);
    if (!row) return;
    const top = list.current.getBoundingClientRect().top + row.offsetTop;
    row.style.transition = "none";
    row.style.transform = `translateY(${current.y - current.grab - top}px)`;
  }

  function place() {
    const current = drag.current;
    if (!current || !list.current) return;
    const rows = [...list.current.children].filter(row => row.dataset.id !== current.id);
    const index = rows.filter(row => {
      const box = row.getBoundingClientRect();
      return box.top + box.height / 2 < current.y;
    }).length;
    setOrder(previous => {
      const from = previous.findIndex(item => item.id === current.id);
      return from === index || from < 0 ? previous : moved(previous, from, index);
    });
  }

  function step() {
    const current = drag.current;
    if (!current) return;
    const edge = 72;
    const speed = current.y < edge ? -Math.ceil((edge - current.y) / 5) : current.y > innerHeight - edge ? Math.ceil((current.y - innerHeight + edge) / 5) : 0;
    if (speed) {
      window.scrollBy(0, speed);
      place();
      follow();
    }
    current.frame = requestAnimationFrame(step);
  }

  function startDrag(event, item) {
    if (saving || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const row = event.currentTarget.closest("li");
    drag.current = {
      id: item.id, pointer: event.pointerId, y: event.clientY, grab: event.clientY - row.getBoundingClientRect().top,
      from: order.findIndex(entry => entry.id === item.id),
    };
    drag.current.frame = requestAnimationFrame(step);
    setDragging(item.id);
    setError("");
  }

  function dragMove(event) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current.y = event.clientY;
    place();
    follow();
  }

  function endDrag(event) {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    cancelAnimationFrame(current.frame);
    drag.current = null;
    // The row settles into its place.
    const row = list.current?.querySelector(`[data-id="${current.id}"]`);
    if (row) {
      row.style.transition = reducedMotion() ? "none" : "transform .16s ease";
      row.style.transform = "";
    }
    setDragging(null);
    const to = order.findIndex(item => item.id === current.id);
    if (to !== current.from) setAnnouncement(`${order[to].title}: ${to + 1}번째로 옮겼어요.`);
  }

  useEffect(() => () => cancelAnimationFrame(drag.current?.frame), []);

  function keyMove(event, index) {
    const to = {ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: order.length - 1}[event.key];
    if (to === undefined) return;
    event.preventDefault();
    move(index, to, {focus: true});
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      await onSave(order.map(item => item.id));
    } catch (failure) {
      setError(failure?.message || "순서를 저장하지 못했습니다.");
      setSaving(false);
    }
  }

  function cancel() {
    if (!changed || window.confirm("바꾼 순서를 저장하지 않고 닫을까요?")) onCancel();
  }

  return <section className="qb-reorder" aria-label={`${noun} 순서 바꾸기`} aria-busy={saving || undefined}>
    <header className="qb-reorder-head">
      <div>
        <h3>{noun} 순서 바꾸기</h3>
        <p>손잡이(<GripVertical size={13} aria-hidden="true" />)를 끌거나 화살표로 옮긴 뒤 저장하세요. 학생에게도 이 순서로 보여요.</p>
      </div>
      <div className="qb-reorder-actions">
        <button type="button" className="qb-reorder-button" onClick={cancel} disabled={saving}>취소</button>
        <button type="button" className="qb-reorder-button qb-reorder-save" onClick={save} disabled={!changed || saving}>{saving ? "저장 중…" : "순서 저장"}</button>
      </div>
    </header>
    {error && <p className="qb-reorder-error" role="alert">{error}</p>}
    <ol ref={list} className="qb-reorder-list" data-dragging={dragging ? true : undefined}>
      {order.map((item, index) => <li key={item.id} data-id={item.id} className={dragging === item.id ? "qb-reorder-row qb-reorder-dragging" : "qb-reorder-row"}>
        <button type="button" className="qb-reorder-handle" disabled={saving}
          aria-label={`${item.title} 옮기기, ${order.length}개 중 ${index + 1}번째`} aria-keyshortcuts="ArrowUp ArrowDown Home End"
          title="끌어서 옮기기 (↑·↓ 키로도 옮겨요)"
          onPointerDown={event => startDrag(event, item)} onPointerMove={dragMove} onPointerUp={endDrag} onPointerCancel={endDrag}
          onKeyDown={event => keyMove(event, index)}>
          <GripVertical size={18} aria-hidden="true" />
        </button>
        <span className="qb-reorder-index" aria-hidden="true">{index + 1}</span>
        {item.icon && <span className="qb-reorder-icon" aria-hidden="true">{item.icon}</span>}
        <span className="qb-reorder-text"><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span>
        {item.tag && <span className="qb-reorder-tag" data-tone={item.tag.tone}>{item.tag.label}</span>}
        <span className="qb-reorder-moves">
          <button type="button" tabIndex={-1} aria-label={`${item.title} 위로`} title="위로" disabled={saving || index === 0} onClick={() => move(index, index - 1)}><ChevronUp size={17} aria-hidden="true" /></button>
          <button type="button" tabIndex={-1} aria-label={`${item.title} 아래로`} title="아래로" disabled={saving || index === order.length - 1} onClick={() => move(index, index + 1)}><ChevronDown size={17} aria-hidden="true" /></button>
        </span>
      </li>)}
    </ol>
    <p className="qb-visually-hidden" aria-live="polite">{announcement}</p>
  </section>;
}
