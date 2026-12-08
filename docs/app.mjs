import { node, document as makeDocument, walk, importMarkdown } from './model.mjs';
import { mountCanvas } from './canvas.mjs?v=touch-drag';
const $ = id => document.getElementById(id);
const storageKey = 'personal-workbench-v1';
function initialState() {
  return { docs: [], recent: [], cover: '' };
}
let state;
try {
  state = JSON.parse(localStorage.getItem(storageKey)) ?? initialState();
} catch {
  state = initialState();
}
let current;
let view = 'outline';
let selected;
let dragged;
let moving;
let camera = {};
let canvas;
let viewportObserver;
let editorField;
const viewport = window.visualViewport;
function resizeWorkspace() {
  if (!viewport) return;
  document.documentElement.style.setProperty('--workspace-height', viewport.height + 'px');
}
viewport?.addEventListener('resize', resizeWorkspace);
resizeWorkspace();
let noticeTimer;
const mobile = matchMedia('(max-width: 640px)');

function create(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}
function button(text, label, action, className) {
  const element = create('button', className, text);
  if (label) {
    element.title = label;
    element.setAttribute('aria-label', label);
  }
  element.onclick = action;
  return element;
}
function notify(message) {
  $('notice').hidden = false;
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
}
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    notify('浏览器存储空间不足，无法保存这次更改。');
    return false;
  }
}
function drawer(open) {
  $('drawer').hidden = !open;
  $('open').hidden = open;
  $('open').setAttribute('aria-expanded', String(open));
  $('shade').hidden = !open || !mobile.matches;
  $('page').inert = open && mobile.matches;
}
drawer(!mobile.matches);
mobile.addEventListener('change', () => drawer(!mobile.matches));
$('open').onclick = () => { drawer(true); $('close').focus(); };
$('close').onclick = $('shade').onclick = () => { drawer(false); $('open').focus(); };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobile.matches && !$('drawer').hidden) $('close').click();
});

function goto(doc, match) {
  current = doc;
  selected = match?.item.id;
  view = 'outline';
  moving = undefined;
  camera = {};
  if (doc) {
    state.recent = [doc.id, ...state.recent.filter(id => id !== doc.id)];
    match?.parents.forEach(parent => { parent.collapsed = false; });
    save();
  }
  if (mobile.matches) drawer(false);
  render();
  if (selected) findEditor(selected)?.scrollIntoView({ block: 'nearest' });
}
$('home').onclick = () => { $('search').value = ''; goto(); };
$('search').oninput = renderLibrary;

function renderLibrary() {
  const query = $('search').value.trim().toLocaleLowerCase();
  $('home').classList.toggle('selected', !current);
  const rows = [];
  for (const doc of state.docs) {
    if (!query || doc.title.toLocaleLowerCase().includes(query)) {
      const row = button(doc.title, null, () => goto(doc), 'entry');
      row.classList.toggle('selected', current === doc && !query);
      rows.push(row);
    }
    if (!query) continue;
    for (const match of walk(doc.children)) {
      if (!match.item.text.toLocaleLowerCase().includes(query)) continue;
      const row = button(doc.title, null, () => goto(doc, match), 'entry');
      row.append(create('span', 'snippet', match.item.text));
      rows.push(row);
    }
  }
  if (!rows.length) rows.push(create('p', 'entry muted', query ? '未找到文档' : '暂无文档'));
  $('library').replaceChildren(...rows);
}

$('new').onclick = () => {
  const doc = makeDocument('未命名文档', [node()]);
  state.docs.push(doc);
  $('search').value = '';
  goto(doc);
  const title = $('page').querySelector('input');
  title.focus();
  title.select();
};
$('import').onclick = () => $('markdownFile').click();
$('markdownFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const source = await file.text();
    if (!source.trim()) return notify('这个 Markdown 文件是空的。');
    const doc = importMarkdown(source, file.name);
    state.docs.push(doc);
    $('search').value = '';
    goto(doc);
  } catch {
    notify('无法读取这个 Markdown 文件。');
  }
};

$('coverFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = create('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const previous = state.cover;
    state.cover = canvas.toDataURL('image/webp', 0.83);
    if (!save()) state.cover = previous;
    if (!current) render();
  } catch {
    notify('无法读取这张图片。');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

function renderHome() {
  const cover = create('div', 'cover');
  if (state.cover) cover.style.backgroundImage = 'url("' + state.cover + '")';
  cover.append(button('✎', '更换头图', () => $('coverFile').click(), 'icon'));
  const body = create('section', 'home-body');
  body.append(create('h1', '', 'Home'));
  if (state.recent.length) body.append(create('h2', '', '最近打开'));
  for (const id of state.recent) {
    const doc = state.docs.find(entry => entry.id === id);
    if (!doc) continue;
    const row = button('', null, () => goto(doc), 'entry recent-row');
    row.append(create('span', 'file-icon'), create('span', '', doc.title));
    body.append(row);
  }
  $('page').replaceChildren(cover, body);
}

function findEditor(id) {
  return document.querySelector('[data-id="' + id + '"] [contenteditable]');
}
function focusNode(id) {
  const field = findEditor(id);
  if (!field) return;
  if (view === 'map') {
    canvas?.reveal(field);
    editMapField(field);
    return;
  }
  field.focus({ preventScroll: view === 'map' });
  getSelection().collapse(field, field.childNodes.length);
}
function update(id, focus = false) {
  selected = id;
  save();
  renderEditor();
  if (focus) focusNode(id);
}
function add(children, after) {
  const entry = node();
  children.splice(after ?? children.length, 0, entry);
  update(entry.id, true);
}
function indent(entry, direction) {
  const { item, siblings, parents } = entry;
  const index = siblings.indexOf(item);
  if (direction < 0 && parents.length) {
    const parent = parents.at(-1);
    const above = parents.at(-2)?.children ?? current.children;
    siblings.splice(index, 1);
    above.splice(above.indexOf(parent) + 1, 0, item);
  } else if (direction > 0 && index > 0) {
    const previous = siblings[index - 1];
    siblings.splice(index, 1);
    previous.children.push(item);
    previous.collapsed = false;
  } else {
    return;
  }
  update(item.id, true);
}
function handleKey(event, item, siblings, parents) {
  if (event.isComposing) return;
  const index = siblings.indexOf(item);
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    add(siblings, index + 1);
  } else if (event.key === 'Tab' && (event.shiftKey ? parents.length : index > 0)) {
    event.preventDefault();
    indent({ item, siblings, parents }, event.shiftKey ? -1 : 1);
  } else if (event.key === 'Backspace' && !item.text && !item.children.length) {
    event.preventDefault();
    siblings.splice(index, 1);
    update((siblings[index - 1] ?? siblings[index] ?? parents.at(-1))?.id, true);
  }
}
function select(entry, row) {
  if (selected === entry.item.id && row.hasAttribute('data-match')) return;
  selected = entry.item.id;
  for (const element of document.querySelectorAll('.node[data-match]')) delete element.dataset.match;
  row.dataset.match = '';
  renderTools();
}
function renderBranch(children, parents = []) {
  const list = create('ul');
  for (const item of children) {
    const li = create('li');
    const row = create('div', 'node');
    row.dataset.id = item.id;
    if (selected === item.id) row.dataset.match = '';
    const entry = { item, siblings: children, parents };
    const field = create('div', '', item.text);
    field.contentEditable = view === 'outline' ? 'plaintext-only' : 'false';
    field.tabIndex = 0;
    field.setAttribute('role', 'textbox');
    field.setAttribute('aria-label', '编辑条目');
    field.setAttribute('aria-multiline', 'true');
    field.oninput = () => { item.text = field.innerText; save(); if (view === 'map') canvas?.connect(); };
    field.onfocus = () => select(entry, row);
    field.onkeydown = event => {
      if (view === 'map' && field.contentEditable === 'false') {
        if (event.key === 'Enter') { event.preventDefault(); editMapField(field); }
        return;
      }
      handleKey(event, item, children, parents);
    };
    const bullet = create('span', 'bullet', '•');
    const fold = item.children.length && button(item.collapsed ? '▸' : '▾',
      item.collapsed ? '展开子项' : '折叠子项', () => {
        item.collapsed = !item.collapsed;
        update(item.id);
      }, 'fold');
    if (view === 'outline') row.append(bullet);
    row.append(field);
    if (fold) row.append(fold);
    if (view === 'map') {
      field.onclick = () => {
        if (!moving) select(entry, row);
      };
      field.ondblclick = () => { if (!moving) editMapField(field); };
      row.onclick = event => {
        if (event.target.closest('button')) return;
        if (moving) moveBranch(item.children, item);
        else select(entry, row);
      };
      row.draggable = true;
      row.ondragstart = event => {
        if (field.isContentEditable) { event.preventDefault(); return; }
        dragged = entry;
        event.dataTransfer.setData('text/plain', item.id);
        event.dataTransfer.effectAllowed = 'move';
      };
      row.ondragend = () => { dragged = undefined; };
      enableDrop(row, item.children, item);
    }
    li.append(row);
    if (!item.collapsed && item.children.length) li.append(renderBranch(item.children, [...parents, item]));
    list.append(li);
  }
  return list;
}

function editMapField(field) {
  if (!field) return;
  if (editorField && editorField !== field) editorField.blur();
  editorField = field;
  field.contentEditable = 'plaintext-only';
  field.onblur = () => {
    field.contentEditable = 'false';
    if (editorField === field) editorField = undefined;
  };
  field.focus({ preventScroll: true });
  getSelection().collapse(field, field.childNodes.length);
}
function canMove(entry, destination, parent) {
  return entry && destination !== entry.siblings && parent !== entry.item &&
    ![...walk(entry.item.children)].some(({ item }) => item === parent);
}
function moveBranch(destination, parent, entry = moving) {
  if (!canMove(entry, destination, parent)) {
    if (moving) notify('请选择另一个父条目。');
    return;
  }
  entry.siblings.splice(entry.siblings.indexOf(entry.item), 1);
  destination.push(entry.item);
  if (parent) parent.collapsed = false;
  moving = dragged = undefined;
  update(entry.item.id);
  if (view === 'map') canvas?.reveal(findEditor(entry.item.id));
}
function enableDrop(target, destination, parent) {
  target.ondragover = event => {
    if (!canMove(dragged, destination, parent)) return;
    event.preventDefault();
    target.classList.add('drop');
  };
  target.ondragleave = () => target.classList.remove('drop');
  target.ondrop = event => {
    target.classList.remove('drop');
    event.preventDefault();
    if (dragged) moveBranch(destination, parent, dragged);
  };
}
function renderTools() {
  const bar = $('tools');
  if (!bar) return;
  const entry = [...walk(current.children)].find(({ item }) => item.id === selected);
  if (moving) {
    bar.replaceChildren(create('span', 'muted', '点选新的父条目'), button('取消', null, () => {
      moving = undefined;
      renderTools();
    }));
    return;
  }
  const actions = [];
  if (entry) {
    const { item, siblings, parents } = entry;
    const index = siblings.indexOf(item);
    if (view === 'map') actions.push(button('编辑', null, () => editMapField(findEditor(item.id))));
    actions.push(
      button('＋ 同级', '新增同级条目', () => add(siblings, index + 1)),
      button('＋ 子项', '添加子项', () => { item.collapsed = false; add(item.children); })
    );
    if (view === 'outline') {
      const promote = button('升一级', null, () => indent(entry, -1));
      promote.disabled = !parents.length;
      const demote = button('降一级', null, () => indent(entry, 1));
      demote.disabled = index === 0;
      actions.push(promote, demote);
    } else {
      actions.push(button('移动', '移动分支', () => {
        moving = entry;
        editorField?.blur();
        renderTools();
      }));
    }
  } else {
    actions.push(button('＋ 条目', '添加一级条目', () => add(current.children)));
  }
  bar.replaceChildren(...actions);
}
function touchBranchDrag(surface, center) {
  let entry;
  let source;
  let target;
  let preview;
  function clear() {
    target?.classList.remove('drop');
    source?.classList.remove('drag-source');
    preview?.remove();
    entry = source = target = preview = undefined;
  }
  function targetAt(event) {
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-id], .map-root');
    if (!surface.contains(element)) return;
    const parent = element === center ? undefined :
      [...walk(current.children)].find(({item}) => item.id === element.dataset.id)?.item;
    const children = parent?.children ?? current.children;
    if (canMove(entry, children, parent)) return { element, children, parent };
  }
  return {
    start(row, event) {
      entry = [...walk(current.children)].find(({item}) => item.id === row.dataset.id);
      if (!entry) return;
      source = row;
      row.classList.add('drag-source');
      preview = create('div', 'branch-preview', entry.item.text || '空白条目');
      preview.setAttribute('aria-hidden', 'true');
      surface.append(preview);
      this.move(event);
    },
    move(event) {
      if (!entry) return;
      preview.style.left = event.clientX - surface.getBoundingClientRect().left + 12 + 'px';
      preview.style.top = event.clientY - surface.getBoundingClientRect().top - 36 + 'px';
      target?.classList.remove('drop');
      target = targetAt(event)?.element;
      target?.classList.add('drop');
    },
    drop(event) {
      const destination = entry && targetAt(event);
      const draggedEntry = entry;
      clear();
      if (destination) moveBranch(destination.children, destination.parent, draggedEntry);
    },
    cancel: clear
  };
}
function renderEditor() {
  const editor = $('editor');
  viewportObserver?.disconnect();
  editorField = undefined;
  editor.className = 'editor ' + view;
  const branches = renderBranch(current.children);
  if (view === 'map') {
    const surface = create('div', 'map-surface');
    const tree = create('div', 'map-tree');
    const root = $('page').querySelector('.docbar input');
    const center = create('div', 'map-root', current.title);
    center.tabIndex = 0;
    center.setAttribute('role', 'textbox');
    center.setAttribute('aria-label', '编辑导图中心标题');
    center.oninput = () => { root.value = center.innerText; root.oninput(); };
    center.onclick = () => {
      if (moving) moveBranch(current.children);
      else {
        selected = undefined;
        tree.querySelector('[data-match]')?.removeAttribute('data-match');
        renderTools();
      }
    };
    center.ondblclick = () => editMapField(center);
    center.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (!center.isContentEditable) editMapField(center);
      else center.blur();
    };
    enableDrop(center, current.children);
    tree.append(center, branches);
    surface.append(tree);
    const controls = create('div', 'map-controls');
    controls.append(
      button('−', '缩小导图', () => canvas.decrease()),
      button('＋', '放大导图', () => canvas.increase()),
      button('适应', '居中并适应画布', () => canvas.fit())
    );
    editor.replaceChildren(surface, controls);
    let manuallyAdjusted = Boolean(camera.scale);
    canvas = mountCanvas(surface, tree, camera, () => {
      manuallyAdjusted = true;
      editorField?.blur();
    }, touchBranchDrag(surface, center));
    viewportObserver = new ResizeObserver(() => {
      if (editorField) canvas.reveal(editorField);
      else if (!manuallyAdjusted) canvas.fit();
      canvas.connect();
    });
    viewportObserver.observe(surface);
    viewportObserver.observe(tree);
    canvas.connect();
    controls.onclick = () => { manuallyAdjusted = true; };
  } else {
    editor.onwheel = null;
    editor.replaceChildren(branches);
  }
  renderTools();
}
function deleteDocument(doc) {
  if (!window.confirm('删除「' + (doc.title || '未命名文档') + '」？此操作无法撤销。')) return;
  const previous = state;
  state = {
    ...state,
    docs: state.docs.filter(entry => entry.id !== doc.id),
    recent: state.recent.filter(id => id !== doc.id)
  };
  if (!save()) {
    state = previous;
    return;
  }
  $('search').value = '';
  goto();
  notify('文档已删除');
}

function renderDocument() {
  const toolbar = create('header', 'docbar');
  const title = create('input');
  title.value = current.title;
  title.setAttribute('aria-label', '编辑文档标题');
  title.oninput = () => {
    current.title = title.value;
    const center = $('editor').querySelector('.map-root');
    if (center && document.activeElement !== center) center.textContent = title.value;
    if (center) canvas?.connect();
    save();
    renderLibrary();
  };
  const views = create('div', 'views');
  for (const [key, label] of [['outline', '大纲'], ['map', '思维导图']]) {
    const tab = button(label, null, () => {
      if (key === view) return;
      view = key;
      moving = undefined;
      camera = {};
      for (const peer of views.children) peer.setAttribute('aria-pressed', String(peer === tab));
      renderEditor();
      if (selected && view === 'outline') findEditor(selected)?.scrollIntoView({ block: 'nearest' });
    });
    tab.setAttribute('aria-pressed', String(key === view));
    views.append(tab);
  }
  const doc = current;
  const remove = button('删除', '删除文档', () => deleteDocument(doc), 'delete-document');
  toolbar.append(title, views, remove);
  const editor = create('section');
  editor.id = 'editor';
  const tools = create('footer', 'editor-tools');
  tools.id = 'tools';
  tools.setAttribute('aria-label', '条目操作');
  tools.onpointerdown = event => {
    if (event.target.closest('button') && document.activeElement?.isContentEditable) event.preventDefault();
  };
  $('page').replaceChildren(toolbar, editor, tools);
  renderEditor();
}
function render() {
  renderLibrary();
  document.body.classList.toggle('document-open', Boolean(current));
  viewportObserver?.disconnect();
  if (current) renderDocument();
  else renderHome();
}
render();
