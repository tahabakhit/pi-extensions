import { sliceByColumn, wrapTextWithAnsi, type TuiMouseEvent } from '@earendil-works/pi-tui';

type Point = {x:number; y:number};
type Row = {text:string; before:string; offset:number};

// The transcript is already plain text. Pi's word wrapping can consume spaces
// between rows, so keep the exact separator instead of guessing from width.
export function wrapTranscript(body: string, width: number) {
  const rows: Row[] = [];
  let end = 0, lineStart = 0;
  for (const line of body.split('\n')) {
    for (const text of wrapTextWithAnsi(line, Math.max(2, width))) {
      const offset = body.indexOf(text, Math.max(end, lineStart));
      rows.push({text, before: body.slice(end, offset), offset});
      end = offset + text.length;
    }
    lineStart += line.length + 1;
  }
  return rows;
}

// Coordinates are cells in the visible wrapped transcript, never raw UTF-16 offsets.
export function selection(onSelected: (text: string) => void) {
  let anchor: Point | undefined, to: Point | undefined;
  let rows: Row[] = [];
  let dragging = false;

  function range(y: number) {
    if (!anchor || !to) return;
    const [a,b] = anchor.y < to.y || (anchor.y === to.y && anchor.x <= to.x) ? [anchor,to] : [to,anchor];
    if (y < a.y || y > b.y) return;
    const line = rows[y].text;
    // Expand both endpoints out to complete graphemes, including when
    // either endpoint lands in the second cell of a wide character.
    const left = y === a.y ? sliceByColumn(line, 0, a.x, true) : '';
    const right = y === b.y ? sliceByColumn(line, 0, b.x + 1) : line;
    return {left, text:right.slice(left.length), rest:line.slice(right.length), before:y === a.y ? '' : rows[y].before};
  }

  function text() {
    return rows.map((_,i) => {
      const r = range(i);
      return r ? r.before + r.text : '';
    }).join('');
  }

  function mouse(event: TuiMouseEvent, inset: number) {
    const point = {x:Math.max(0,event.x - inset), y:event.y - 1};
    if (event.type === 'press') {
      anchor = to = undefined;
      dragging = false;
      if (event.button !== 'left' || !rows[point.y]?.text) return false;
      anchor = point;
      dragging = true;
      return true;
    }
    if (!dragging || !anchor) return false;
    if (event.type === 'drag') {
      to = {...point,y:Math.max(0,Math.min(rows.length - 1,point.y))};
    }
    if (event.type === 'release') {
      dragging = false;
      const value = text();
      if (value.trim()) onSelected(value);
    }
    return false;
  }

  function render(lines: Row[], highlight: (s:string) => string) {
    if (lines.length !== rows.length || lines.some((v,i) => rows[i] !== v)) {
      anchor = to = undefined;
      dragging = false;
    }
    rows = lines;
    return rows.map((line,i) => {
      const r = range(i);
      return r ? r.left + highlight(r.text) + r.rest : line.text;
    });
  }
  return {text, mouse, render};
}
