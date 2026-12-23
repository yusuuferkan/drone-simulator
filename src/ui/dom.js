/** Tiny element builder: h('div.card', { onclick }, child, 'text'). */
export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}

export const fmt = (v, d = 2) => Number(v).toFixed(d);

export function slider({ label, value, min, max, step = 0.01, show = (v) => fmt(v), onchange, hint }) {
  const out = h('output', {}, show(value));
  const id = `s${Math.random().toString(36).slice(2, 8)}`;
  const inp = h('input', {
    type: 'range', id, min, max, step, value,
    oninput: () => {
      out.textContent = show(+inp.value);
      onchange(+inp.value);
    },
  });
  inp.value = value;
  return h('div.row', {}, h('label', { htmlFor: id, title: hint }, label), inp, out);
}

export function toggle({ label, value, onchange, hint }) {
  const inp = h('input', { type: 'checkbox', checked: value, onchange: () => onchange(inp.checked) });
  return h('label.row.check', { title: hint }, h('span', {}, label), inp, h('i'));
}

export function choice({ label, value, options, onchange }) {
  const box = h('div.seg', { role: 'group', 'aria-label': label });
  const draw = (v) => box.replaceChildren(...options.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(id === v), onclick: () => { draw(id); onchange(id); } }, name)));
  draw(value);
  return h('div.row', {}, h('span', {}, label), box);
}
