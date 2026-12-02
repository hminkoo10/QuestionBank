'use client';

import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Download, Library, Printer, X } from 'lucide-react';
import './card-deck-sheet.css';

function csvCell(text) {
  const value = /^[\s\uFEFF]*[=+@-]/u.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + value.replaceAll('"', '""') + '"';
}

function downloadDeck(material) {
  const rows = [['front', 'back', 'pronunciation'], ...material.cards.map(card => [card.front, card.back, card.pronunciation || ''])];
  const content = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (material.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || '카드') + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CardDeckSheet({ material }) {
  const dialog = useRef(null);
  if (!material.cards?.length) return null;
  return <>
    <button className="qb-action" type="button" onClick={() => dialog.current.showModal()}>
      <Library size={16} /> 단어장
    </button>
    {typeof document !== 'undefined' && createPortal(<dialog ref={dialog} className="qb-deck-sheet" aria-labelledby="qb-deck-sheet-title">
      <header>
        <div><h2 id="qb-deck-sheet-title">{material.title}</h2><p>{material.cards.length}개 카드</p></div>
        <button className="qb-icon-button" type="button" aria-label="단어장 닫기" onClick={() => dialog.current.close()}><X size={19} /></button>
      </header>
      <div className="qb-deck-sheet-actions">
        <button className="qb-action" type="button" onClick={() => window.print()}><Printer size={16} /> 인쇄</button>
        <button className="qb-action" type="button" onClick={() => downloadDeck(material)}><Download size={16} /> 텍스트 CSV</button>
      </div>
      <div className="qb-deck-sheet-scroll">
        <table>
          <thead><tr><th scope="col">번호</th><th scope="col">앞면</th><th scope="col">뒷면</th></tr></thead>
          <tbody>{material.cards.map((card, index) => (
            <tr key={card.id}><td>{index + 1}</td><td>{card.front}</td><td>{card.back}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </dialog>, document.body)}
  </>;
}
