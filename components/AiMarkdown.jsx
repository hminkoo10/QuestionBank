"use client";

import {ExamInline} from "./examPresentation.jsx";
import {answerBlocks, splitMarks} from "./aiAnswer.js";

// Renders the AI helper's answers: the blocks from aiAnswer.js, with ==marks== as a
// highlighter and the exam's own inline markup (math, bold, code, underline).

function Inline({text}) {
  return splitMarks(text).map((part, index) => part.mark
    ? <mark key={index}><ExamInline text={part.text} /></mark>
    : <ExamInline key={index} text={part.text} />);
}

function Block({block}) {
  switch (block.type) {
    case "heading": return <p className="qb-ai-md-heading"><Inline text={block.text} /></p>;
    case "rule": return <hr />;
    case "code": return <pre><code>{block.text}</code></pre>;
    case "quote": return <blockquote><Blocks blocks={block.children} /></blockquote>;
    case "table": return <div className="qb-ai-md-table"><table>
      {block.head && <thead><tr>{block.head.map((cell, index) => <th key={index} scope="col"><Inline text={cell} /></th>)}</tr></thead>}
      <tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}><Inline text={cell} /></td>)}</tr>)}</tbody>
    </table></div>;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return <Tag start={block.ordered && block.start !== 1 ? block.start : undefined}>
        {block.items.map((item, index) => <li key={index}><Inline text={item.text} />{item.children.length > 0 && <Blocks blocks={item.children} />}</li>)}
      </Tag>;
    }
    default: return <p><Inline text={block.text} /></p>;
  }
}

function Blocks({blocks}) {
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

export default function AiMarkdown({text}) {
  return <div className="qb-ai-md"><Blocks blocks={answerBlocks(text)} /></div>;
}
