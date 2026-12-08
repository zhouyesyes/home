import { node, walk } from './model.mjs';
import { mountCanvas } from './canvas.mjs?v=editor-rebuild';

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function control(text, label, action, className = '') {
  const el = element('button', className, text);
  el.type = 'button';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.onclick = action;
  return el;
}

export function mountDocument(page, doc, options) {
  let view = 'outline';
  let selected = options.selected;
  let observer, canvas, menu, editable, cancelDrag;
  let camera = {};
  const rows = new Map();
  const lifetime = new AbortController();
  const header = element('header', 'document-header');
  const title = element('input', 'document-title');
  title.value = doc.title;
  title.setAttribute('aria-label', '编辑文档标题');
  title.oninput = () => {
    doc.title = title.value;
    const root = area.querySelector('.map-root');
    if (root) root.textContent = doc.title || '未命名文档';
    canvas?.connect();
    options.save();
    options.titleChanged();
  };
  const switcher = element('div', 'document-views');
  const tabs = [
    control('大纲', '大纲', () => switchView('outline')),
    control('导图', '思维导图', () => switchView('map'))
  ];
  switcher.append(...tabs);
  header.append(title, switcher, control('⋯', '文档操作', event => {
    showMenu(event.currentTarget, [['删除文档', () => options.remove(doc)]]);
  }));
  const area = element('section', 'document-area');
  const tools = element('footer', 'document-tools');
  tools.setAttribute('aria-label', '条目操作');
  tools.onpointerdown = event => {
    if (editable && event.target.closest('button')) event.preventDefault();
  };
  page.replaceChildren(header, area, tools);

  function selectedEntry() {
    return rows.get(selected)?.entry;
  }
  function select(id) {
    rows.get(selected)?.row.removeAttribute('data-selected');
    selected = id;
    rows.get(id)?.row.setAttribute('data-selected', '');
    renderTools();
  }
  function closeMenu() {
    menu?.remove();
    menu = undefined;
  }
  document.addEventListener('pointerdown', event => {
    if (menu && !menu.contains(event.target)) closeMenu();
  }, { signal: lifetime.signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
  }, { signal: lifetime.signal });
  function showMenu(anchor, actions) {
    closeMenu();
    menu = element('div', 'document-menu');
    for (const [label, action] of actions) {
      menu.append(control(label, label, () => { closeMenu(); action(); }));
    }
    page.append(menu);
    const bounds = page.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left - bounds.left, bounds.width - menu.offsetWidth - 8));
    const below = rect.bottom - bounds.top + 6;
    const top = below + menu.offsetHeight <= bounds.height - 8 ? below :
      Math.max(8, rect.top - bounds.top - menu.offsetHeight - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }
  function showNodeMenu(record) {
    select(record.entry.item.id);
    const { item } = record.entry;
    const actions = [['编辑文字', () => edit(record)]];
    if (item.children.length) {
      actions.push([item.collapsed ? '展开子项' : '折叠子项', () => {
        item.collapsed = !item.collapsed;
        commit();
      }]);
    }
    actions.push(['新增同级', () => insert(record.entry)], ['新增子项', () => insert(record.entry, true)]);
    actions.push(['删除条目', () => {
      if (!window.confirm('删除这个条目和它的所有子项？')) return;
      const { siblings, parents } = record.entry;
      siblings.splice(siblings.indexOf(item), 1);
      selected = parents.at(-1)?.id;
      commit();
    }]);
    showMenu(record.row, actions);
  }
  function longPress(handle, action) {
    let timer, start, held;
    handle.onpointerdown = event => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      held = false;
      start = event;
      timer = setTimeout(() => { held = true; action(); }, 420);
    };
    handle.onpointermove = event => {
      if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 7) clearTimeout(timer);
    };
    handle.onpointerup = handle.onpointercancel = handle.onpointerleave = () => {
      clearTimeout(timer);
      start = undefined;
    };
    handle.addEventListener('click', event => {
      if (!held) return;
      held = false;
      event.stopImmediatePropagation();
      event.preventDefault();
    }, true);
    handle.oncontextmenu = event => {
      event.preventDefault();
      clearTimeout(timer);
      action();
    };
  }
  function commit(editId) {
    options.save();
    render();
    if (editId) edit(rows.get(editId));
  }
  function insert(entry, asChild = false) {
    const item = node();
    if (asChild) {
      entry.item.children.push(item);
      entry.item.collapsed = false;
    } else if (entry) {
      entry.siblings.splice(entry.siblings.indexOf(entry.item) + 1, 0, item);
    } else {
      doc.children.push(item);
    }
    selected = item.id;
    commit(item.id);
  }
  function shift(entry, direction) {
    const { item, siblings, parents } = entry;
    const index = siblings.indexOf(item);
    const parent = parents.at(-1);
    if (direction > 0 && index > 0) {
      const older = siblings[index - 1];
      siblings.splice(index, 1);
      older.children.push(item);
      older.collapsed = false;
    } else if (direction < 0 && parent) {
      const above = parents.at(-2)?.children ?? doc.children;
      siblings.splice(index, 1);
      above.splice(above.indexOf(parent) + 1, 0, item);
    } else return;
    selected = item.id;
    commit(item.id);
  }
  function edit(record) {
    if (!record) return;
    const { field, row, entry } = record;
    if (editable === field) return;
    editable?.blur();
    select(entry.item.id);
    if (view === 'map') canvas.reveal(row);
    field.contentEditable = 'plaintext-only';
    editable = field;
    field.focus({ preventScroll: view === 'map' });
    getSelection()?.collapse(field, field.childNodes.length);
  }
  function registerDrag(handle, record) {
    handle.oncontextmenu = event => event.preventDefault();
    handle.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      closeMenu();
      handle.setPointerCapture(event.pointerId);
      const startX = event.clientX, startY = event.clientY;
      let target;
      const clear = () => {
        record.row.classList.remove('dragging');
        target?.classList.remove('drop-target');
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
        cancelDrag = undefined;
      };
      cancelDrag = clear;
      handle.onpointermove = move => {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < 6 && !record.row.classList.contains('dragging')) return;
        record.row.classList.add('dragging');
        target?.classList.remove('drop-target');
        target = undefined;
        const hovered = document.elementFromPoint(move.clientX, move.clientY)?.closest('.map-node, .map-root');
        if (!hovered || !area.contains(hovered)) return;
        const parent = rows.get(hovered.dataset.id)?.entry.item;
        const { item, siblings } = record.entry;
        const destination = parent?.children ?? doc.children;
        if (destination === siblings || parent === item || [...walk(item.children)].some(child => child.item === parent)) return;
        target = hovered;
        target.classList.add('drop-target');
      };
      handle.onpointerup = () => {
        const destination = target;
        clear();
        if (!destination) return;
        const parent = rows.get(destination.dataset.id)?.entry.item;
        const { item, siblings } = record.entry;
        siblings.splice(siblings.indexOf(item), 1);
        (parent?.children ?? doc.children).push(item);
        if (parent) parent.collapsed = false;
        commit();
        canvas.reveal(rows.get(item.id)?.row);
      };
      handle.onpointercancel = handle.onlostpointercapture = clear;
    };
  }
  function branch(items, parents = []) {
    const list = element('ul', 'document-branches');
    for (const item of items) {
      const li = document.createElement('li');
      const row = element('div', view === 'map' ? 'map-node' : 'outline-node');
      row.dataset.id = item.id;
      if (item.id === selected) row.setAttribute('data-selected', '');
      if (item.collapsed && item.children.length) row.setAttribute('data-folded', '');
      const field = element('div', 'node-text', item.text);
      field.tabIndex = 0;
      field.setAttribute('role', 'textbox');
      field.setAttribute('aria-label', '编辑条目');
      field.setAttribute('aria-multiline', 'true');
      field.dataset.placeholder = '空白条目';
      const entry = { item, siblings: items, parents };
      const record = { entry, row, field };
      rows.set(item.id, record);
      field.onfocus = () => {
        if (field.isContentEditable) editable = field;
        select(item.id);
      };
      field.oninput = () => {
        item.text = field.innerText;
        options.save();
        canvas?.connect();
      };
      field.onblur = () => {
        if (editable !== field) return;
        editable = undefined;
        if (view === 'map') field.removeAttribute('contenteditable');
      };
      field.onkeydown = event => {
        if (event.isComposing) return;
        if (!field.isContentEditable && event.key === 'Enter') {
          event.preventDefault();
          edit(record);
        } else if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          insert(entry);
        } else if (event.key === 'Tab' && (event.shiftKey ? parents.length : items.indexOf(item) > 0)) {
          event.preventDefault();
          shift(entry, event.shiftKey ? -1 : 1);
        }
      };
      if (view === 'outline') {
        field.contentEditable = 'plaintext-only';
        const bullet = control('•', '条目操作', () => showNodeMenu(record), 'outline-bullet');
        bullet.dataset.folded = String(Boolean(item.collapsed && item.children.length));
        longPress(bullet, () => showNodeMenu(record));
        row.append(bullet, field);
      } else {
        row.append(field);
        row.onclick = event => {
          if (!event.target.closest('button')) select(item.id);
        };
        field.ondblclick = () => edit(record);
        longPress(field, () => { if (!field.isContentEditable) showNodeMenu(record); });
        const grip = control('⠿', '拖动分支', () => {}, 'branch-handle');
        registerDrag(grip, record);
        row.append(grip);
      }
      li.append(row);
      if (item.children.length && !item.collapsed) li.append(branch(item.children, [...parents, item]));
      list.append(li);
    }
    return list;
  }
  function renderTools() {
    const record = rows.get(selected);
    const entry = record?.entry;
    const actions = [];
    if (view === 'map' && record) actions.push(control('编辑', '编辑节点', () => edit(record)));
    actions.push(control(entry ? '＋ 同级' : '＋ 条目', entry ? '新增同级' : '新增一级条目', () => insert(entry)));
    if (entry) {
      actions.push(control('＋ 子项', '新增子项', () => insert(entry, true)));
      if (view === 'outline') {
        const up = control('升一级', '升一级', () => shift(entry, -1));
        up.disabled = !entry.parents.length;
        const down = control('降一级', '降一级', () => shift(entry, 1));
        down.disabled = entry.siblings.indexOf(entry.item) === 0;
        actions.push(up, down);
      }
      actions.push(control('⋯', '选中条目的操作', () => showNodeMenu(record)));
    }
    tools.replaceChildren(...actions);
  }
  function render() {
    closeMenu();
    cancelDrag?.();
    observer?.disconnect();
    editable = canvas = undefined;
    rows.clear();
    area.className = 'document-area ' + view;
    tabs.forEach((tab, index) => tab.setAttribute('aria-pressed', String(index === (view === 'map' ? 1 : 0))));
    const list = branch(doc.children);
    if (view === 'outline') {
      area.replaceChildren(list);
      if (!doc.children.length) area.append(control('＋ 添加第一条', '添加第一条', () => insert(), 'first-entry'));
    } else {
      const surface = element('div', 'map-surface');
      const tree = element('div', 'map-tree');
      const root = control(doc.title || '未命名文档', '导图中心', () => select(undefined), 'map-root');
      tree.append(root, list);
      surface.append(tree);
      const zoom = element('div', 'map-controls');
      zoom.append(
        control('−', '缩小导图', () => canvas.decrease()),
        control('＋', '放大导图', () => canvas.increase()),
        control('全图', '居中显示全图', () => canvas.fit())
      );
      area.replaceChildren(surface, zoom);
      canvas = mountCanvas(surface, tree, camera, closeMenu);
      observer = new ResizeObserver(() => {
        canvas?.connect();
        if (editable) canvas?.reveal(editable);
      });
      observer.observe(tree);
      observer.observe(surface);
      canvas.connect();
    }
    renderTools();
  }
  function switchView(next) {
    if (view === next) return;
    view = next;
    camera = {};
    render();
    if (view === 'outline') rows.get(selected)?.row.scrollIntoView({ block: 'nearest' });
  }
  render();
  rows.get(selected)?.row.scrollIntoView({ block: 'nearest' });
  return () => {
    observer?.disconnect();
    cancelDrag?.();
    lifetime.abort();
  };
}
