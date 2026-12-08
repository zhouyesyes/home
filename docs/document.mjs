import { node, walk } from './model.mjs';
import { mountCanvas } from './canvas.mjs?v=direct-edit';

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
  let savedOutline = structuredClone(doc.children);
  const history = [];
  function saveOutline() {
    history.push(savedOutline);
    if (history.length > 80) history.shift();
    savedOutline = structuredClone(doc.children);
    options.save();
    const undoControl = tools.querySelector('[aria-label="撤销更改"]');
    if (undoControl) undoControl.disabled = false;
  }
  function undo() {
    if (!history.length) return;
    doc.children = history.pop();
    savedOutline = structuredClone(doc.children);
    options.save();
    render();
  }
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
  header.append(title, switcher, control('文档操作', '文档操作', event => {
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
  function editDetails(record) {
    const { item } = record.entry;
    const dialog = element('dialog', 'entry-details');
    const form = element('form', '');
    form.method = 'dialog';
    form.append(element('h2', '', '条目属性'));
    const inputs = {};
    for (const [key, label, tag] of [['note', '备注', 'textarea'], ['link', '链接（https://）', 'input']]) {
      const wrapper = element('label', '', label);
      const input = element(tag, '');
      if (key === 'link') input.type = 'url';
      input.value = item[key] ?? '';
      wrapper.append(input);
      form.append(wrapper);
      inputs[key] = input;
    }
    const actions = element('div', 'entry-detail-actions');
    actions.append(control('取消', '取消', () => dialog.close()));
    const save = element('button', '', '保存');
    save.type = 'submit';
    actions.append(save);
    form.append(actions);
    form.onsubmit = event => {
      event.preventDefault();
      const link = inputs.link.value.trim();
      if (link && !/^https?:\/\//i.test(link)) {
        inputs.link.setCustomValidity('请输入 http 或 https 链接');
        inputs.link.reportValidity();
        return;
      }
      item.note = inputs.note.value.trim();
      item.link = link;
      dialog.close();
      commit();
    };
    inputs.link.oninput = () => inputs.link.setCustomValidity('');
    dialog.onclose = () => dialog.remove();
    dialog.append(form);
    page.append(dialog);
    dialog.showModal();
  }
  function duplicate(entry) {
    const copy = structuredClone(entry.item);
    copy.id = crypto.randomUUID();
    for (const child of walk(copy.children)) child.item.id = crypto.randomUUID();
    entry.siblings.splice(entry.siblings.indexOf(entry.item) + 1, 0, copy);
    selected = copy.id;
    commit();
  }
  function toggleTask(item) {
    item.checked = item.checked === undefined ? false : undefined;
    commit();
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
    actions.push(['备注与链接', () => editDetails(record)], ['复制条目', () => duplicate(record.entry)], ['删除条目', () => {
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
    saveOutline();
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
    let timer, pointer, armed, moved, target, marker;
    let suppressClick = false;
    function clear() {
      clearTimeout(timer);
      marker?.remove();
      record.row.classList.remove('dragging');
      target?.row.classList.remove('drop-target');
      timer = pointer = armed = moved = target = marker = cancelDrag = undefined;
    }
    handle.addEventListener('click', event => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    handle.oncontextmenu = event => {
      if (!handle.isContentEditable) event.preventDefault();
    };
    handle.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || handle.isContentEditable) return;
      suppressClick = false;
      pointer = event;
      cancelDrag = clear;
      const arm = () => {
        armed = true;
        handle.setPointerCapture(event.pointerId);
      };
      timer = setTimeout(arm, 330);
    };
    handle.onpointermove = event => {
      if (pointer?.pointerId !== event.pointerId) return;
      if (!moved && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) < 7) return;
      if (!armed) { clear(); return; }
      event.stopPropagation();
      moved = suppressClick = true;
      closeMenu();
      record.row.classList.add('dragging');
      target?.row.classList.remove('drop-target');
      marker?.remove();
      marker = target = undefined;
      const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('.map-node, .map-root');
      if (!row || !area.contains(row) || row === record.row) return;
      const hit = rows.get(row.dataset.id)?.entry;
      const bounds = row.getBoundingClientRect();
      const relative = (event.clientY - bounds.top) / bounds.height;
      const edge = hit && (relative < .28 ? 'before' : relative > .72 ? 'after' : '');
      const parent = edge ? hit.parents.at(-1) : hit?.item;
      const siblings = edge ? hit.siblings : parent?.children ?? doc.children;
      const item = record.entry.item;
      if (parent === item || [...walk(item.children)].some(child => child.item === parent)) return;
      if (!edge && siblings === record.entry.siblings) return;
      target = { row, parent, siblings, hit: edge ? hit : undefined, after: edge === 'after' };
      if (!edge) { row.classList.add('drop-target'); return; }
      marker = element('div', 'insert-marker');
      const areaBounds = area.getBoundingClientRect();
      marker.style.left = bounds.left - areaBounds.left + 'px';
      marker.style.top = (edge === 'before' ? bounds.top : bounds.bottom) - areaBounds.top + 'px';
      marker.style.width = Math.max(bounds.width, 24) + 'px';
      area.append(marker);
    };
    handle.onpointerup = event => {
      if (pointer?.pointerId !== event.pointerId) return;
      const destination = target;
      const openMenu = armed && !moved;
      clear();
      if (openMenu) {
        suppressClick = true;
        showNodeMenu(record);
      }
      if (!destination) return;
      const { item, siblings } = record.entry;
      siblings.splice(siblings.indexOf(item), 1);
      const index = destination.hit ? destination.siblings.indexOf(destination.hit.item) + Number(destination.after) : destination.siblings.length;
      destination.siblings.splice(index, 0, item);
      if (destination.parent) destination.parent.collapsed = false;
      selected = item.id;
      commit();
      canvas.reveal(rows.get(item.id)?.row);
    };
    handle.onpointercancel = handle.onlostpointercapture = clear;
  }
  function branch(items, parents = []) {
    const list = element('ul', 'document-branches');
    for (const item of items) {
      const li = document.createElement('li');
      const row = element('div', view === 'map' ? 'map-node' : 'outline-node');
      row.dataset.id = item.id;
      if (view === 'map') row.dataset.depth = String(Math.min(parents.length + 1, 3));
      if (item.id === selected) row.setAttribute('data-selected', '');
      if (item.collapsed && item.children.length) row.setAttribute('data-folded', '');
      const field = element('div', 'node-text', item.text);
      if (item.bold) field.classList.add('strong-node');
      if (item.checked) field.classList.add('checked-node');
      const content = element('div', 'entry-content');
      content.append(field);
      if (item.note) content.append(element('div', 'entry-note', item.note));
      if (/^https?:\/\//i.test(item.link ?? '')) {
        const link = element('a', 'entry-link', '打开链接');
        link.href = item.link;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        content.append(link);
      }
      if (item.checked !== undefined) {
        const check = element('input', 'entry-check');
        check.type = 'checkbox';
        check.checked = item.checked;
        check.setAttribute('aria-label', '完成条目');
        check.onchange = () => { item.checked = check.checked; commit(); };
        row.append(check);
      }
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
        saveOutline();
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
        row.prepend(bullet);
        row.append(content);
      } else {
        row.append(content);
        field.onclick = event => {
          if (field.isContentEditable) return;
          const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
          edit(record);
          if (caret && field.contains(caret.startContainer)) {
            const selection = getSelection();
            selection?.removeAllRanges();
            selection?.addRange(caret);
          }
        };
        registerDrag(field, record);
        const addChild = control('+', '在此节点添加子项', () => insert(entry, true), 'map-add-child');
        row.append(addChild);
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
      actions.push(
        control('粗体', '切换粗体', () => { entry.item.bold = !entry.item.bold; commit(); }),
        control('待办', '切换待办', () => toggleTask(entry.item)),
        control('备注', '备注与链接', () => editDetails(record))
      );
      actions.push(control('条目操作', '选中条目的操作', () => showNodeMenu(record)));
    }
    const undoButton = control('撤销', '撤销更改', undo);
    undoButton.disabled = !history.length;
    tools.replaceChildren(...actions, undoButton);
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
      canvas = mountCanvas(surface, tree, camera, () => {
        closeMenu();
        editable?.blur();
      });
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
