const MARKUP_TYPES = new Set(["Highlight", "Underline", "StrikeOut", "Squiggly"]);

function rectangle(points) {
  if (!points || points.length < 4) return null;
  return [
    Math.min(points[0], points[2]), Math.min(points[1], points[3]),
    Math.max(points[0], points[2]), Math.max(points[1], points[3]),
  ];
}

function markupRects(annotation) {
  const points = annotation.quadPoints;
  const rects = [];
  if (points?.length >= 8) {
    for (let i = 0; i + 7 < points.length; i += 8) {
      const xs = [points[i], points[i + 2], points[i + 4], points[i + 6]];
      const ys = [points[i + 1], points[i + 3], points[i + 5], points[i + 7]];
      rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
  }
  return rects.length ? rects : [rectangle(annotation.rect)].filter(Boolean);
}

function pageText(content) {
  let text = "";
  let previous = null;
  const items = [];
  for (const item of content.items) {
    if (typeof item.str !== "string") continue;
    const [a, b, c, d, x, y] = item.transform;
    const height = Math.abs(d) || item.height || 0;
    const horizontal = Math.abs(b) <= 0.01 && Math.abs(c) <= 0.01 && a > 0 && item.width > 0;
    if (item.str && previous && text && !/\s$/.test(text) && !/^\s/.test(item.str)) {
      if (horizontal && previous.horizontal && Math.abs(y - previous.y) > Math.max(height, previous.height) * 0.5) {
        text += "\n";
      } else if (!horizontal || !previous.horizontal || x - (previous.x + previous.width) > height * 0.12) {
        text += " ";
      }
    }
    const start = text.length;
    text += item.str;
    const style = content.styles[item.fontName] || {};
    if (horizontal && item.str.trim()) {
      items.push({
        text: item.str, start, x, y, width: item.width,
        bottom: y + height * (style.descent ?? -0.2),
        top: y + height * (style.ascent ?? 0.8),
      });
    }
    if (item.hasEOL) text += "\n";
    if (item.str) previous = { x, y, width: item.width, height, horizontal };
  }
  return { text, items };
}

function selectedRange(items, rects) {
  const matches = [];
  for (const item of items) {
    for (const [left, bottom, right, top] of rects) {
      if (item.top <= bottom || item.bottom >= top || item.x + item.width <= left || item.x >= right) continue;
      const start = Math.max(0, Math.floor((left - item.x) / item.width * item.text.length));
      const end = Math.min(item.text.length, Math.ceil((right - item.x) / item.width * item.text.length));
      if (end > start) matches.push([item.start + start, item.start + end]);
    }
  }
  if (!matches.length) return null;
  return { start: Math.min(...matches.map(match => match[0])), end: Math.max(...matches.map(match => match[1])), method: "highlight_overlap" };
}

function nearestRange(items, rect) {
  if (!rect) return null;
  let nearest = null;
  let distance = Infinity;
  for (const item of items) {
    const dx = Math.max(rect[0] - (item.x + item.width), item.x - rect[2], 0);
    const dy = Math.max(rect[1] - item.top, item.bottom - rect[3], 0);
    const candidate = Math.hypot(dx, dy);
    if (candidate < distance) {
      nearest = item;
      distance = candidate;
    }
  }
  if (!nearest || distance > 80) return null;
  return { start: nearest.start, end: nearest.start + nearest.text.length, method: "nearest_text" };
}

function nearbyText(items, rects) {
  if (!rects.length) return null;
  const bottom = Math.min(...rects.map(rect => rect[1]));
  const top = Math.max(...rects.map(rect => rect[3]));
  const text = items.filter(item => item.top >= bottom - 20 && item.bottom <= top + 20)
    .map(item => item.text + " ").join("")
    .replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 1000) : null;
}

function commentText(annotation) {
  return (annotation.contentsObj?.str || annotation.contents || "").trim();
}

function isDuplicateNote(note, annotations) {
  if (note.subtype !== "Text" || !note.rect || note.inReplyTo) return false;
  const noteRect = rectangle(note.rect);
  return annotations.some(markup => {
    if (!MARKUP_TYPES.has(markup.subtype) || !commentText(markup) ||
        commentText(markup) !== commentText(note) ||
        (markup.titleObj?.str || "") !== (note.titleObj?.str || "")) return false;
    const rects = markupRects(markup);
    const first = rects[0];
    const right = Math.max(...rects.map(rect => rect[2]));
    // Some PDF producers add a note icon immediately to the right of a markup
    // and repeat the same comment in both annotations.
    return first && Math.abs(noteRect[0] - right - 2) <= 3 &&
      Math.abs(noteRect[3] - first[3]) <= 3;
  });
}

function inlineComment(comment) {
  return `\n[PDF comment ${JSON.stringify({
    id: comment.id,
    type: comment.type,
    author: comment.author,
    reply_to: comment.reply_to,
    placement: comment.anchor?.method || "unplaced",
    highlighted_text: comment.highlighted_text,
    text: comment.comment,
  })}]\n`;
}

function insertionOffset(text, end) {
  let offset = end;
  const isWordCharacter = character => character && /[\p{L}\p{N}\p{M}]/u.test(character);
  const previous = Array.from(text.slice(Math.max(0, offset - 2), offset)).at(-1);
  let next = String.fromCodePoint(text.codePointAt(offset) || 0);
  if (isWordCharacter(previous) && isWordCharacter(next)) {
    while (offset < text.length && isWordCharacter(next)) {
      offset += next.length;
      next = String.fromCodePoint(text.codePointAt(offset) || 0);
    }
  }
  while (offset < text.length && /[.,;:!?'"’”)\]]/u.test(text[offset])) offset++;
  return offset;
}

function annotatedText(text, comments) {
  const placed = comments.filter(comment => comment.anchor)
    .sort((a, b) => a.anchor.insert_at - b.anchor.insert_at || a.anchor.start - b.anchor.start);
  let result = "";
  let offset = 0;
  for (const comment of placed) {
    result += text.slice(offset, comment.anchor.insert_at) + inlineComment(comment);
    offset = comment.anchor.insert_at;
  }
  result += text.slice(offset);
  const unplaced = comments.filter(comment => !comment.anchor);
  if (unplaced.length) {
    result += "\n[Comments without a reliable text location]\n";
    for (const comment of unplaced) result += inlineComment(comment);
  }
  return result;
}

export async function extractComments(pdf, fileName, onProgress = () => {}) {
  const comments = [];
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    onProgress(pageNumber, pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    const [annotations, content] = await Promise.all([
      page.getAnnotations({ intent: "any" }),
      page.getTextContent(),
    ]);
    const { text: fullText, items } = pageText(content);
    const pageComments = [];
    for (const annotation of annotations) {
      const text = commentText(annotation);
      if (!text || annotation.subtype === "Popup" || isDuplicateNote(annotation, annotations)) continue;
      const rects = MARKUP_TYPES.has(annotation.subtype) ? markupRects(annotation) :
        [rectangle(annotation.rect)].filter(Boolean);
      const anchor = MARKUP_TYPES.has(annotation.subtype) ? selectedRange(items, rects) :
        nearestRange(items, rectangle(annotation.rect));
      pageComments.push({
        id: annotation.id,
        page: pageNumber,
        type: annotation.subtype || "Unknown",
        author: annotation.titleObj?.str || null,
        comment: text,
        highlighted_text: MARKUP_TYPES.has(annotation.subtype) && anchor ?
          fullText.slice(anchor.start, anchor.end).replace(/\s+/g, " ").trim() : null,
        nearby_text: nearbyText(items, rects),
        reply_to: annotation.inReplyTo || null,
        created: annotation.creationDate || null,
        modified: annotation.modificationDate || null,
        position: rectangle(annotation.rect),
        anchor,
      });
    }
    const byId = new Map(pageComments.map(comment => [comment.id, comment]));
    const resolved = new Set();
    function resolveReply(comment, visiting = new Set()) {
      if (resolved.has(comment)) return comment.anchor;
      if (visiting.has(comment)) return null;
      visiting.add(comment);
      const parent = byId.get(comment.reply_to);
      if (parent) {
        const anchor = resolveReply(parent, visiting);
        comment.anchor = anchor ? { ...anchor, method: "reply_to_annotation" } : null;
      }
      visiting.delete(comment);
      resolved.add(comment);
      return comment.anchor;
    }
    for (const comment of pageComments) resolveReply(comment);
    for (const comment of pageComments) {
      if (!comment.anchor) continue;
      const anchor = comment.anchor;
      // Do not split UTF-16 surrogate pairs when estimating character positions.
      if (anchor.start > 0 && /[\uDC00-\uDFFF]/.test(fullText[anchor.start]) &&
          /[\uD800-\uDBFF]/.test(fullText[anchor.start - 1])) anchor.start--;
      if (anchor.end < fullText.length && /[\uDC00-\uDFFF]/.test(fullText[anchor.end]) &&
          /[\uD800-\uDBFF]/.test(fullText[anchor.end - 1])) anchor.end++;
      anchor.insert_at = insertionOffset(fullText, anchor.end);
      if (anchor.method === "highlight_overlap") {
        comment.highlighted_text = fullText.slice(anchor.start, anchor.end).replace(/\s+/g, " ").trim();
      }
    }
    comments.push(...pageComments);
    pages.push({
      page: pageNumber,
      text_available: Boolean(fullText.trim()),
      text: fullText,
      annotated_text: annotatedText(fullText, pageComments),
    });
    page.cleanup();
  }
  comments.sort((a, b) => a.page - b.page || (b.position?.[3] ?? 0) - (a.position?.[3] ?? 0));
  return {
    schema_version: "2.0",
    document: { file_name: fileName, page_count: pdf.numPages },
    context_note: "Document text is extracted in PDF reading order. Comment locations and highlighted text are approximate; verify against the original.",
    pages,
    comments,
  };
}
