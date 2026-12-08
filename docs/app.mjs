import { node, document as makeDocument, walk, importMarkdown } from './model.mjs';
import { story } from './sample.mjs';

const $ = id => document.getElementById(id);
const storageKey = 'personal-workbench-v1';
function initialState() {
  const docs = [importMarkdown(story, '故事.md'), makeDocument('故事的世界')];
  return { docs, recent: docs.map(doc => doc.id), cover: '' };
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
  if (!rows.length) rows.push(create('p', 'entry muted', '未找到文档'));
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
  body.append(create('h1', '', 'Home'), create('h2', '', '最近打开'));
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
  field.focus();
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
function handleKey(event, item, siblings, parents) {
  if (event.isComposing) return;
  const index = siblings.indexOf(item);
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    add(siblings, index + 1);
  }
  if (event.key === 'Tab' && event.shiftKey && parents.length) {
    event.preventDefault();
    const parent = parents.at(-1);
    const above = parents.at(-2)?.children ?? current.children;
    siblings.splice(index, 1);
    above.splice(above.indexOf(parent) + 1, 0, item);
    update(item.id, true);
  } else if (event.key === 'Tab' && !event.shiftKey && index > 0) {
    event.preventDefault();
    const previous = siblings[index - 1];
    siblings.splice(index, 1);
    previous.children.push(item);
    previous.collapsed = false;
    update(item.id, true);
  }
  if (event.key === 'Backspace' && !item.text && !item.children.length) {
    event.preventDefault();
    siblings.splice(index, 1);
    update((siblings[index - 1] ?? siblings[index] ?? parents.at(-1))?.id, true);
  }
}

function renderBranch(children, parents = []) {
  const list = create('ul');
  for (const item of children) {
    const li = create('li');
    const row = create('div', 'node');
    row.dataset.id = item.id;
    if (selected === item.id) row.dataset.match = '';
    const toggle = button(item.children.length ? (item.collapsed ? '▸' : '▾') : '·',
      item.collapsed ? '展开子项' : '折叠子项', () => {
        item.collapsed = !item.collapsed;
        update(item.id);
        document.querySelector('[data-id="' + item.id + '"] button')?.focus();
      });
    toggle.disabled = !item.children.length;
    const field = create('div', '', item.text);
    field.contentEditable = 'plaintext-only';
    field.setAttribute('role', 'textbox');
    field.setAttribute('aria-label', '编辑条目');
    field.setAttribute('aria-multiline', 'true');
    field.style.whiteSpace = 'pre-wrap';
    field.oninput = () => { item.text = field.innerText; save(); };
    field.onfocus = () => {
      selected = item.id;
      document.querySelectorAll('.node[data-match]').forEach(element => delete element.dataset.match);
      row.dataset.match = '';
    };
    field.onkeydown = event => handleKey(event, item, children, parents);
    const child = button('+', '添加子项', () => {
      item.collapsed = false;
      add(item.children);
    });
    row.append(toggle, field, child);
    if (view === 'map') {
      const grip = button('⠿', '拖动分支', () => {});
      grip.draggable = true;
      grip.ondragstart = event => {
        dragged = { item, children };
        event.dataTransfer.setData('text/plain', item.id);
        event.dataTransfer.effectAllowed = 'move';
      };
      grip.ondragend = () => { dragged = undefined; };
      row.prepend(grip);
      enableDrop(row, item.children, item);
    }
    li.append(row);
    if (!item.collapsed && item.children.length) li.append(renderBranch(item.children, [...parents, item]));
    list.append(li);
  }
  return list;
}

function enableDrop(target, destination, parent) {
  function canDrop() {
    return dragged && destination !== dragged.children && parent !== dragged.item &&
      ![...walk(dragged.item.children)].some(({ item }) => item === parent);
  }
  target.ondragover = event => {
    if (!canDrop()) return;
    event.preventDefault();
    target.classList.add('drop');
  };
  target.ondragleave = () => target.classList.remove('drop');
  target.ondrop = event => {
    target.classList.remove('drop');
    if (!canDrop()) return;
    event.preventDefault();
    dragged.children.splice(dragged.children.indexOf(dragged.item), 1);
    destination.push(dragged.item);
    if (parent) parent.collapsed = false;
    const id = dragged.item.id;
    dragged = undefined;
    update(id);
  };
}

function renderEditor() {
  const editor = $('editor');
  editor.className = 'editor ' + view;
  const branches = renderBranch(current.children);
  if (view === 'map') {
    const tree = create('div', 'map-tree');
    const root = $('page').querySelector('.docbar input');
    const center = create('div', 'map-root node', current.title);
    center.contentEditable = 'plaintext-only';
    center.setAttribute('role', 'textbox');
    center.setAttribute('aria-label', '编辑导图中心标题');
    center.oninput = () => { root.value = center.innerText; root.oninput(); };
    center.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); };
    enableDrop(center, current.children);
    tree.append(center, branches);
    editor.replaceChildren(tree);
  } else {
    editor.replaceChildren(branches);
  }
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
    save();
    renderLibrary();
  };
  const views = create('div', 'views');
  for (const [key, label] of [['outline', '大纲'], ['map', '思维导图']]) {
    const tab = button(label, null, () => {
      view = key;
      for (const peer of views.children) peer.setAttribute('aria-pressed', String(peer === tab));
      renderEditor();
      if (selected) findEditor(selected)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    tab.setAttribute('aria-pressed', String(key === view));
    views.append(tab);
  }
  toolbar.append(title, views, button('＋ 条目', '添加一级条目', () => add(current.children)));
  const editor = create('section');
  editor.id = 'editor';
  $('page').replaceChildren(toolbar, editor);
  renderEditor();
}
function render() {
  renderLibrary();
  if (current) renderDocument();
  else renderHome();
}
render();
