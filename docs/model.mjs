export function node(text = '') {
  return { id: crypto.randomUUID(), text, children: [], collapsed: false };
}

export function document(title, children = []) {
  return { id: crypto.randomUUID(), title, children };
}

export function* walk(children, parents = []) {
  for (const item of children) {
    yield { item, siblings: children, parents };
    yield* walk(item.children, [...parents, item]);
  }
}

export function importMarkdown(source, filename) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines.findIndex(line => line.trim());
  const heading = first >= 0 && lines[first].match(/^#\s+(.+)$/);
  const doc = document(heading ? heading[1].trim() : filename.replace(/\.(md|markdown)$/i, ''));
  const stack = [];
  let section;
  for (const line of lines.slice(heading ? first + 1 : 0)) {
    if (!line.trim()) continue;
    const list = line.match(/^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (list) {
      const indent = list[1].replace(/\t/g, '    ').length;
      while (stack.length && stack.at(-1).indent >= indent) stack.pop();
      const entry = node(list[2].trim());
      (stack.at(-1)?.entry.children ?? section?.children ?? doc.children).push(entry);
      stack.push({ indent, entry });
    } else if (/^[ \t]/.test(line) && stack.length) {
      stack.at(-1).entry.text += '\n' + line.trim();
    } else {
      section = node(line.trim().replace(/^#{1,6}\s+/, ''));
      doc.children.push(section);
      stack.length = 0;
    }
  }
  return doc;
}
